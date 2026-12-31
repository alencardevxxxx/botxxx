// Ao arrancar, pergunta ao Discord os IDs atuais dos emojis da aplicação e, antes de
// cada envio, troca os IDs do código que já não existem pelo ID atual com o mesmo nome.
const { REST } = require("discord.js");

const KNOWN = {
  "1588044646355828756": "home",
  "1588044648012714196": "interaction",
  "1588044649753215016": "brush",
  "1588044651544191126": "image",
  "1588044653268049970": "send",
  "1588044654916407407": "clock",
  "1588044656745386096": "search",
  "1588044660528652328": "app",
  "1588044662520807545": "up",
  "1588044664785604739": "reload",
  "1588044668623397074": "left",
  "1588044670473339043": "right",
  "1588044672180158524": "down",
  "1588044673866272838": "hashtag",
  "1588044675854368869": "file",
  "1588044677540745366": "more",
  "1588044679226597507": "config",
  "1588044680921227325": "member",
  "1588044682724778084": "hammer",
  "1588044684633313382": "pallete",
  "1588044687074132099": "check",
  "1588044689444053012": "trash",
  "1588044695282393108": "info",
  "1588044701242490960": "security",
  "1588044705051189249": "note",
  "1588044706888024205": "T_",
  "1588044710897917971": "return",
  "1588044712919437362": "eraser",
};

const swap = new Map(); // ID do código -> ID atual

const fix = (value) => {
  if (typeof value === "string") {
    return value.replace(/(<a?:\w+:)(\d{17,20})>/g, (all, start, id) => (swap.has(id) ? `${start}${swap.get(id)}>` : all));
  }
  if (Array.isArray(value)) return value.map(fix);
  if (!value || typeof value !== "object") return value;
  if (typeof value.toJSON === "function") return fix(value.toJSON());
  if (Object.getPrototypeOf(value) !== Object.prototype) return value;
  const out = Object.fromEntries(Object.entries(value).map(([key, v]) => [key, fix(v)]));
  if (out.name && swap.has(out.id)) out.id = swap.get(out.id);
  return out;
};

const original = REST.prototype.request;
REST.prototype.request = function (options) {
  if (swap.size && options?.body) options = { ...options, body: fix(options.body) };
  return original.call(this, options);
};

async function syncEmojis(client) {
  const emojis = await client.application.emojis.fetch();
  const byName = new Map(emojis.map((e) => [e.name.toLowerCase(), e.id]));
  const missing = [];
  swap.clear();
  for (const [id, name] of Object.entries(KNOWN)) {
    if (emojis.has(id)) continue;
    const current = byName.get(name.toLowerCase());
    if (current) swap.set(id, current);
    else missing.push(name);
  }
  console.log(`[EMOJIS] App ${client.application.id}: ${emojis.size} emojis, ${swap.size} IDs corrigidos.`);
  if (missing.length) console.warn(`[EMOJIS] Não existem nesta aplicação: ${missing.join(", ")}`);
}

module.exports = { syncEmojis };
