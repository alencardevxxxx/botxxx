// Aviso "Tudo certo · Salvo" no topo dos painéis: toda alteração de configuração feita por uma interação
// mostra o que mudou (antes → depois), em um container separado na mesma mensagem, e some após 5s.
// Ligar/desligar (valores sim/não) não gera aviso.
//
// Precisa ser carregado no index.js ANTES dos models e do utils/componentStyle.
const { AsyncLocalStorage } = require("node:async_hooks");
const mongoose = require("mongoose");
const { MessagePayload, MessageFlags } = require("discord.js");

const NOTICE_ID = 990001; // id do componente, para achar o aviso e tirar depois
const SHOW_MS = 5000;
const MAX_LINES = 6;
const WATCHED = /^(GuildConfig|TicketPanel|\w+Config)$/;
const IGNORED = /^(_id|__v|guildId|updatedAt|createdAt|snapshot|active|lockdown|pendingUnbans|pausedUntil|slashHash|structure|autoInvite\w*|messageId|sent|ticketCounter|rewardsGranted|verifiedUsers|tokenEnc)$/;

const LABELS = {
  prefix: "Prefixo", mode: "Modo", access: "Quem pode usar", cooldown: "Tempo de espera", amount: "Quantidade",
  color: "Cor", text: "Texto", title: "Título", description: "Descrição", message: "Mensagem", name: "Nome",
  label: "Nome do botão", emoji: "Emoji", image: "Imagem", thumbnail: "Imagem de canto", thumb: "Imagem de canto",
  banner: "Banner", avatar: "Avatar", footer: "Rodapé", placeholder: "Texto do menu", url: "Link",
  channelId: "Canal", alertChannelId: "Canal de alertas", logChannelId: "Canal de registro", logsChannel: "Canal de logs",
  welcomeChannel: "Canal de boas-vindas", leaveChannel: "Canal de saída", welcomeMessage: "Mensagem de boas-vindas",
  leaveMessage: "Mensagem de saída", welcomeTitle: "Título de boas-vindas", leaveTitle: "Título de saída",
  autoRoles: "Cargos automáticos", botAutoRoles: "Cargos automáticos de bots", roles: "Cargos", allowedRoles: "Cargos permitidos",
  blockedRoles: "Cargos bloqueados", staffRoles: "Cargos da equipe", attendRoles: "Cargos que atendem",
  mentionRoles: "Cargos mencionados", exemptRoles: "Cargos isentos", exemptChannels: "Canais isentos",
  exemptUsers: "Pessoas isentas", trustedUsers: "Pessoas de confiança", trustedRoles: "Cargos de confiança",
  allowedChannels: "Canais permitidos", blockedChannels: "Canais bloqueados", allowedDomains: "Domínios liberados",
  blockedDomains: "Domínios bloqueados", allowedGuilds: "Servidores parceiros", allowedTypes: "Tipos liberados",
  blockTypes: "Tipos que apaga", wrappers: "Texto entre símbolos", allowedBots: "Bots liberados",
  allowedBotIds: "Bots liberados por ID", limit: "Limite", windowSec: "Janela em segundos", threshold: "Entradas",
  punishment: "Punição", action: "Ação", inviterAction: "Punição de quem adicionou", timeoutMin: "Duração do timeout",
  noticeSec: "Duração do aviso", noticeSeconds: "Duração do aviso", response: "Resposta", level: "Nível",
  panels: "Painéis", options: "Opções", buttons: "Botões", categories: "Categorias", statuses: "Status",
  presenceState: "Texto do status", presenceName: "Nome da atividade", presenceUrl: "Link da transmissão",
  presenceDetails: "Detalhes", state: "Texto do status", statusText: "Texto do status",
  allowRoles: "Cargos liberados", allowUsers: "Pessoas liberadas", denyRoles: "Cargos bloqueados", denyUsers: "Pessoas bloqueadas",
};

const context = new AsyncLocalStorage();

// ---------- O que mudou ----------
const plain = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
const get = (obj, path) => path.split(".").reduce((o, k) => o?.[k], obj);
const isObject = (v) => v && typeof v === "object" && !Array.isArray(v);
const isEmpty = (v) => v === undefined || v === null || v === "" || (Array.isArray(v) && !v.length);

// Compara até o valor final; listas de objetos do mesmo tamanho são comparadas item a item
function diff(path, before, after, out) {
  const key = path.split(".").filter((p) => !/^\d+$/.test(p)).pop() ?? "";
  if (IGNORED.test(key)) return;
  if (JSON.stringify(before) === JSON.stringify(after) || (isEmpty(before) && isEmpty(after))) return;
  const nested =
    (isObject(after) && (isObject(before) || before === undefined)) ||
    (Array.isArray(before) && Array.isArray(after) && before.length === after.length && after.every(isObject));
  if (nested) {
    for (const k of new Set([...Object.keys(before ?? {}), ...Object.keys(after)])) diff(`${path}.${k}`, before?.[k], after[k], out);
    return;
  }
  if (typeof after === "boolean" || typeof before === "boolean") return; // ligar/desligar
  if (key === "mode" && (before === "off" || after === "off")) return;
  out.set(path, { key, before: out.get(path)?.before ?? before, after });
}

function record(before, after, paths) {
  const store = context.getStore();
  if (!store) return;
  for (const path of paths) diff(path, plain(get(before, path)), plain(get(after, path)), store.changes);
}

const pathsOf = (update) => [
  ...new Set(
    Object.entries(update ?? {})
      .flatMap(([k, v]) => (k === "$setOnInsert" ? [] : k.startsWith("$") ? Object.keys(v ?? {}) : [k]))
      .map((p) => p.split(".$")[0])
  ),
];

const safe = async (fn) => {
  try {
    await fn();
  } catch (err) {
    console.error("[AVISO] Não consegui comparar a alteração:", err?.message ?? err);
  }
};

function plugin(schema) {
  const watching = (model) => context.getStore() && WATCHED.test(model?.modelName ?? "");
  const query = { query: true, document: false };
  const writes = ["updateOne", "findOneAndUpdate", "deleteOne", "findOneAndDelete"];
  const panelName = (doc) => doc?.name || doc?.title || "Painel";

  for (const op of writes) {
    schema.pre(op, query, async function () {
      if (!watching(this.model)) return;
      await safe(async () => {
        this._noticeBefore = await this.model.findOne(this.getFilter()).lean();
      });
    });
    schema.post(op, query, async function () {
      if (!watching(this.model)) return;
      await safe(async () => {
        const before = this._noticeBefore;
        if (op === "deleteOne" || op === "findOneAndDelete") {
          // painel de ticket apagado não é "restaurar o padrão"
          if (before && this.model.modelName === "TicketPanel") context.getStore().events.push(`Painel excluído · **${panelName(before)}**`);
          else if (before) context.getStore().restored = true;
          return;
        }
        const after = await this.model.findOne(this.getFilter()).lean();
        if (after) record(before, after, pathsOf(this.getUpdate()));
      });
    });
  }

  schema.pre("save", async function () {
    if (!watching(this.constructor)) return;
    this.$locals.noticeNew = this.isNew;
    if (this.isNew) return;
    await safe(async () => {
      this.$locals.noticePaths = this.modifiedPaths();
      this.$locals.noticeBefore = await this.constructor.findById(this._id).lean();
    });
  });
  schema.post("save", async function () {
    const { noticeNew, noticeBefore, noticePaths } = this.$locals;
    delete this.$locals.noticeNew;
    delete this.$locals.noticePaths;
    // só painel novo conta: os outros registros novos são os padrões que o bot cria sozinho
    if (noticeNew) {
      if (this.constructor.modelName === "TicketPanel") context.getStore()?.events.push(`Painel criado · **${panelName(this)}**`);
      return;
    }
    if (noticePaths) await safe(async () => record(noticeBefore, this.toObject(), noticePaths));
  });
}

// ---------- Texto ----------
function show(value, key) {
  if (isEmpty(value)) return "`Nenhum`";
  if (Array.isArray(value)) return `\`${value.length} ${value.length === 1 ? "item" : "itens"}\``;
  if (isObject(value)) return "`alterado`";
  const textValue = String(value);
  if (/^\d{17,20}$/.test(textValue)) {
    if (/role/i.test(key)) return `<@&${textValue}>`;
    if (/channel/i.test(key)) return `<#${textValue}>`;
  }
  const short = textValue.replace(/[`\n\r]+/g, " ").trim();
  return `\`${short.length > 40 ? `${short.slice(0, 39)}…` : short}\``;
}

function noticeText(store) {
  const changes = [...store.changes.values()];
  const lines = changes.slice(0, MAX_LINES).map(({ key, before, after }) => {
    const label = LABELS[key] ?? "Ajuste";
    // item criado ou removido de uma lista de registros (painéis de bio e de tag, opções...)
    const size = (v) => (Array.isArray(v) ? v.length : 0);
    if (Array.isArray(after) && after.some(isObject) && size(after) > size(before)) return `- ${label} · **item criado**`;
    if (Array.isArray(before) && before.some(isObject) && size(after) < size(before)) return `- ${label} · **item removido**`;
    // duas listas do mesmo tamanho ficariam iguais ("2 itens → 2 itens")
    const [from, to] = [show(before, key), show(after, key)];
    return from === to ? `- ${label} · **atualizado**` : `- ${label} · ~~${from}~~ → **${to}**`;
  });
  if (changes.length > MAX_LINES) lines.push(`- e mais ${changes.length - MAX_LINES}`);
  lines.unshift(...store.events.map((e) => `- ${e}`));
  if (!lines.length) lines.push("- Configuração restaurada ao padrão");
  return `-# Tudo certo\n### Salvo\n${lines.join("\n")}\n-# Por <@${store.interaction.user.id}> · <t:${Math.floor(Date.now() / 1000)}:R>`;
}

// ---------- Tela ----------
const json = (c) => (typeof c?.toJSON === "function" ? c.toJSON() : c);
const count = (c) => 1 + (c.components ?? []).reduce((n, x) => n + count(x), 0) + (c.accessory ? 1 : 0);
const chars = (c) => (c.content?.length ?? 0) + (c.components ?? []).reduce((n, x) => n + chars(x), 0);
const sum = (list, fn) => list.reduce((n, x) => n + fn(x), 0);

// Só a própria mensagem do painel recebe o aviso (nunca mensagens enviadas em canais)
function isPanelTarget(target, interaction) {
  return target === interaction || target === interaction.webhook || (interaction.message && target === interaction.message);
}

function decorate(components, store) {
  const list = components.map(json);
  if (!list.some((c) => c.type === 17)) return components;
  const notice = { type: 17, id: NOTICE_ID, components: [{ type: 10, content: noticeText(store) }] };
  if (sum(list, count) + count(notice) > 40 || sum(list, chars) + chars(notice) > 4000) return components;
  return [notice, ...list];
}

const original = MessagePayload.prototype.resolveBody;
MessagePayload.prototype.resolveBody = function (...args) {
  const store = context.getStore();
  if (
    store && !store.shown && !this.body && Array.isArray(this.options?.components) &&
    (store.changes.size || store.events.length || store.restored) && isPanelTarget(this.target, store.interaction)
  ) {
    const components = decorate(this.options.components, store);
    if (components !== this.options.components) {
      store.shown = true;
      this.options = { ...this.options, components, allowedMentions: { parse: [] } };
      setTimeout(() => remove(store.interaction), SHOW_MS).unref?.();
    }
  }
  return original.apply(this, args);
};

// Lê a tela como está AGORA: se a pessoa já navegou, o aviso não existe mais e nada é feito
async function remove(interaction) {
  try {
    const message = await interaction.fetchReply();
    const list = message.components.map(json);
    if (!list.some((c) => c.id === NOTICE_ID)) return;
    await interaction.editReply({ components: list.filter((c) => c.id !== NOTICE_ID), flags: MessageFlags.IsComponentsV2 });
  } catch (err) {
    console.error("[AVISO] Não consegui remover o aviso:", err?.message ?? err);
  }
}

// Envolve o tratamento de uma interação
function run(interaction, fn) {
  // um clique dentro dos 5s não pode enxergar o aviso como parte do painel
  const message = interaction.message;
  if (message?.components?.some((c) => c.id === NOTICE_ID)) {
    message.components = message.components.filter((c) => c.id !== NOTICE_ID);
  }
  return context.run({ interaction, changes: new Map(), events: [], restored: false, shown: false }, fn);
}

function install() {
  mongoose.plugin(plugin);
}

module.exports = { install, run, plugin, NOTICE_ID };
