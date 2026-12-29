// Listas de bots liberados por ID (inclusive bots que ainda não estão no servidor): Anti-bot e Anti-link.
const MAX_BOT_IDS = 100;
const SNOWFLAKE = /^\d{17,20}$/;

// Lê IDs ou menções, separados por linha, espaço ou vírgula, e confere no Discord se cada um é um bot.
// previous: IDs já salvos (não são conferidos de novo).
async function parseBotIds(client, input, previous = []) {
  const known = new Set(previous);
  const tokens = [...new Set(String(input ?? "").split(/[\s,;]+/).filter(Boolean))];
  const list = [];
  const invalid = [];

  for (const token of tokens.slice(0, MAX_BOT_IDS * 2)) {
    const id = token.replace(/^<@!?(\d+)>$/, "$1");
    if (list.length >= MAX_BOT_IDS) break;
    if (list.includes(id)) continue;
    if (known.has(id)) {
      list.push(id);
      continue;
    }
    const user = SNOWFLAKE.test(id) ? await client.users.fetch(id).catch(() => null) : null;
    if (user?.bot) list.push(id);
    else invalid.push(token.replace(/`/g, "'").slice(0, 25));
  }
  return { list, invalid: invalid.slice(0, 10) };
}

// mode "add": soma à lista salva. mode "edit": a lista digitada substitui a salva.
async function applyBotIds(client, mode, input, saved) {
  const { list, invalid } = await parseBotIds(client, input, saved);
  const result = mode === "add" ? [...new Set([...saved, ...list])] : list;
  const notes = [];
  if (invalid.length) notes.push(`Não adicionei (ID inválido ou não é bot): ${invalid.map((v) => `\`${v}\``).join(", ")}.`);
  if (result.length > MAX_BOT_IDS) notes.push(`O limite é de ${MAX_BOT_IDS} bots; o excedente ficou de fora.`);
  return { list: result.slice(0, MAX_BOT_IDS), notes };
}

module.exports = { MAX_BOT_IDS, applyBotIds };
