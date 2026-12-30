// Baixa imagem/GIF/link e deixa no formato que o Discord aceita como figurinha (PNG/APNG/GIF, 320px, 512 KiB).
// Acima do limite, comprime sozinho: menos cores, tamanho menor e, em animações, menos quadros.
const dns = require("node:dns/promises");
const zlib = require("node:zlib");
const sharp = require("sharp");
const { MAX_FILE_BYTES, detectType } = require("./stickers");

const MAX_DOWNLOAD = 8 * 1024 * 1024;
const PRIVATE = /^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::|fc|fd|fe80)/i;
const fail = (message) => new Error(message);

// Só endereços públicos: um link no chat não pode fazer o bot acessar a rede interna
async function safeFetch(url, hops = 0) {
  const target = new URL(url);
  if (target.protocol !== "https:") throw fail("o link precisa ser https");
  const addresses = await dns.lookup(target.hostname, { all: true });
  if (addresses.some((a) => PRIVATE.test(a.address))) throw fail("link não permitido");
  const res = await fetch(target, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
  const next = res.headers.get("location");
  if (next && hops < 3) return safeFetch(new URL(next, target).href, hops + 1);
  if (!res.ok) throw fail("não consegui baixar o arquivo");
  if (Number(res.headers.get("content-length")) > MAX_DOWNLOAD) throw fail("arquivo grande demais");
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_DOWNLOAD) throw fail("arquivo grande demais");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// ---------- Compressão ----------

const MAX_PIXELS = 60_000_000; // soma de todos os quadros: protege a memória da hospedagem
const MAX_SIDE = 320;

// Tentativas da mais fiel para a mais leve: [lado, cores, usa 1 a cada N quadros]
const ANIMATED_LEVELS = [
  [320, 256, 1], [320, 128, 1], [320, 256, 2], [320, 128, 2], [240, 256, 2], [240, 128, 2],
  [240, 64, 2], [160, 128, 2], [160, 64, 3], [128, 32, 4], [96, 16, 6],
];
const STATIC_LEVELS = [[320, 256], [320, 128], [320, 64], [240, 128], [240, 64], [160, 64], [160, 32]];

const fit = (side) => ({ width: side, height: side, fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } });

// Monta os quadros de um APNG (o sharp só lê o primeiro). Devolve null se o PNG não for animado.
async function readApng(buffer) {
  let header;
  let animated = false;
  const shared = []; // PLTE, tRNS etc.: valem para todos os quadros
  const parts = [];
  let current = null;
  for (let at = 8; at + 12 <= buffer.length; ) {
    const size = buffer.readUInt32BE(at);
    const type = buffer.toString("latin1", at + 4, at + 8);
    const data = buffer.subarray(at + 8, at + 8 + size);
    if (type === "IHDR") header = data;
    else if (type === "acTL") animated = true;
    else if (type === "fcTL") {
      current = {
        width: data.readUInt32BE(4), height: data.readUInt32BE(8),
        left: data.readUInt32BE(12), top: data.readUInt32BE(16),
        delay: Math.round((data.readUInt16BE(20) * 1000) / (data.readUInt16BE(22) || 100)),
        dispose: data[24], blend: data[25], data: [],
      };
      parts.push(current);
    } else if (type === "IDAT") current?.data.push(data);
    else if (type === "fdAT") current?.data.push(data.subarray(4));
    else if (type !== "IEND") shared.push(buffer.subarray(at, at + 12 + size));
    at += 12 + size;
  }
  if (!animated || !parts.length) return null;

  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  if (width * height * parts.length > MAX_PIXELS) throw fail("animação grande demais");

  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "latin1");
    data.copy(out, 8);
    out.writeUInt32BE(zlib.crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };

  const canvas = Buffer.alloc(width * height * 4);
  const frames = [];
  const delays = [];
  for (const part of parts) {
    const ihdr = Buffer.from(header);
    ihdr.writeUInt32BE(part.width, 0);
    ihdr.writeUInt32BE(part.height, 4);
    const png = Buffer.concat([
      buffer.subarray(0, 8), chunk("IHDR", ihdr), ...shared,
      chunk("IDAT", Buffer.concat(part.data)), chunk("IEND", Buffer.alloc(0)),
    ]);
    const pixels = await sharp(png).toColourspace("srgb").ensureAlpha().raw().toBuffer();
    const previous = Buffer.from(canvas);

    for (let y = 0; y < part.height; y++) {
      for (let x = 0; x < part.width; x++) {
        const from = (y * part.width + x) * 4;
        const to = ((y + part.top) * width + x + part.left) * 4;
        const alpha = pixels[from + 3] / 255;
        if (part.blend === 0 || alpha === 1) pixels.copy(canvas, to, from, from + 4);
        else if (alpha > 0) {
          const below = (canvas[to + 3] / 255) * (1 - alpha);
          const total = alpha + below;
          for (let c = 0; c < 3; c++) canvas[to + c] = Math.round((pixels[from + c] * alpha + canvas[to + c] * below) / total);
          canvas[to + 3] = Math.round(total * 255);
        }
      }
    }
    frames.push(Buffer.from(canvas));
    delays.push(part.delay || 100);

    if (part.dispose === 1) {
      for (let y = part.top; y < part.top + part.height; y++) {
        canvas.fill(0, (y * width + part.left) * 4, (y * width + part.left + part.width) * 4);
      }
    } else if (part.dispose === 2) previous.copy(canvas);
  }
  return { frames, delays, width, height };
}

// GIF e WebP animados
async function readAnimated(buffer, meta) {
  const { data, info } = await sharp(buffer, { animated: true, limitInputPixels: MAX_PIXELS })
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .toColourspace("srgb")
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const height = info.pageHeight ?? info.height / meta.pages;
  const size = info.width * height * 4;
  const frames = Array.from({ length: meta.pages }, (_, i) => data.subarray(i * size, (i + 1) * size));
  const delays = frames.map((_, i) => meta.delay?.[i] || 100);
  return { frames, delays, width: info.width, height };
}

async function compressAnimated({ frames, delays, width, height }) {
  for (const [side, colours, step] of ANIMATED_LEVELS) {
    const picked = [];
    const delay = [];
    for (let i = 0; i < frames.length; i += step) {
      picked.push(await sharp(frames[i], { raw: { width, height, channels: 4 } }).resize(fit(side)).raw().toBuffer());
      // o tempo dos quadros pulados vai para o que ficou: a velocidade não muda
      delay.push(delays.slice(i, i + step).reduce((sum, d) => sum + d, 0));
    }
    const out = await sharp(Buffer.concat(picked), {
      raw: { width: side, height: side * picked.length, channels: 4, pageHeight: side },
      limitInputPixels: false,
    })
      .gif({ colours, delay, loop: 0, effort: 4, interFrameMaxError: colours < 256 ? 8 : 0 })
      .toBuffer();
    if (out.length <= MAX_FILE_BYTES) return out;
  }
  throw fail("não consegui reduzir a animação para 512 KiB");
}

async function compressStatic(buffer) {
  for (const [side, colours] of STATIC_LEVELS) {
    const out = await sharp(buffer, { limitInputPixels: MAX_PIXELS })
      .rotate() // respeita a orientação de fotos de celular
      .resize(fit(side))
      .png({ compressionLevel: 9, ...(colours < 256 && { palette: true, colours }) })
      .toBuffer();
    if (out.length <= MAX_FILE_BYTES) return out;
  }
  throw fail("não consegui reduzir a imagem para 512 KiB");
}

async function prepare(url) {
  return compress(await safeFetch(url));
}

async function compress(buffer) {
  const type = detectType(buffer);
  const meta = await sharp(buffer).metadata().catch(() => {
    throw fail("o link ou arquivo não é uma imagem");
  });
  const apng = type?.ext === "png" && buffer.includes("acTL");
  // Já está no padrão: envia o original, sem mexer
  const fits = buffer.length <= MAX_FILE_BYTES;
  if (fits && type?.ext === "gif") return { buffer, adjusted: false };
  if (fits && type?.ext === "png" && meta.width <= MAX_SIDE && meta.height <= MAX_SIDE) return { buffer, adjusted: false };

  const animation = apng ? await readApng(buffer) : meta.pages > 1 ? await readAnimated(buffer, meta) : null;
  const out = animation ? await compressAnimated(animation) : await compressStatic(buffer);
  return { buffer: out, adjusted: true };
}

module.exports = { prepare, compress, safeFetch };
