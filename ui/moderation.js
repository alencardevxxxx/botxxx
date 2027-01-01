const {
  ContainerBuilder,
  TextDisplayBuilder,
  SectionBuilder,
  ThumbnailBuilder,
  SeparatorBuilder,
  ButtonBuilder,
  ButtonStyle,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  escapeMarkdown,
} = require("discord.js");
const { formatDuration } = require("../utils/formatDuration");

// Adiciona os textos ao painel. Com avatarUrl, os textos ficam numa Section
// com a foto do usuário no canto (ThumbnailBuilder); sem avatarUrl, textos normais.
function addTexts(container, texts, avatarUrl) {
  const displays = texts.map((t) => new TextDisplayBuilder().setContent(t));

  if (!avatarUrl) {
    container.addTextDisplayComponents(...displays);
    return;
  }

  const section = new SectionBuilder()
    .addTextDisplayComponents(...displays)
    .setThumbnailAccessory(new ThumbnailBuilder().setURL(avatarUrl));
  container.addSectionComponents(section);
}

const CONFIRM_VERBS = {
  ban: "banir",
  unban: "desbanir",
  kick: "expulsar",
  mute: "mutar",
  unmute: "desmutar",
};

// Opções de quanto do histórico apagar no ban (em segundos; o Discord aceita no máximo 7 dias)
const DELETE_OPTIONS = [
  [0, "Não apagar mensagens"],
  [3600, "Apagar a última 1 hora"],
  [21600, "Apagar as últimas 6 horas"],
  [43200, "Apagar as últimas 12 horas"],
  [86400, "Apagar as últimas 24 horas"],
  [259200, "Apagar os últimos 3 dias"],
  [604800, "Apagar os últimos 7 dias"],
];

// Painel de confirmação: Components V2 sem container.
// No ban vem o select no topo; depois o texto e os botões (cinza).
function buildConfirmPanel({ action, userId, username, reason, duration = null, deleteSeconds = 0 }) {
  const components = [];

  if (action === "ban") {
    const select = new StringSelectMenuBuilder()
      .setCustomId("mod_delete")
      .setPlaceholder("Apagar mensagens do usuário")
      .addOptions(
        DELETE_OPTIONS.map(([seconds, label]) => ({
          label,
          value: String(seconds),
          default: seconds === deleteSeconds,
        }))
      );
    components.push(new ActionRowBuilder().addComponents(select));
  }

  const motivo = String(reason ?? "").replace(/\s+/g, " ").trim().slice(0, 1000);
  const tempo = action === "mute" ? ` por **${formatDuration(duration)}**` : "";

  components.push(
    new TextDisplayBuilder().setContent(
      `- <:alert:1588601874276421662> Você deseja realmente **${CONFIRM_VERBS[action]}** (\`${username} (${userId})\`)${tempo} ?\n` +
        `    - <:note:1588044705051189249> **Motivo** · **${motivo ? escapeMarkdown(motivo) : "Sem motivo"}**`
    )
  );

  const confirmBtn = new ButtonBuilder()
    .setCustomId("mod_confirm")
    .setLabel("Confirmar")
    .setEmoji({ id: "1588601053287420006", name: "che" })
    .setStyle(ButtonStyle.Secondary);

  const cancelBtn = new ButtonBuilder()
    .setCustomId("mod_cancel")
    .setLabel("Cancelar")
    .setEmoji({ id: "1588600865932054579", name: "X_" })
    .setStyle(ButtonStyle.Secondary);

  components.push(new ActionRowBuilder().addComponents(confirmBtn, cancelBtn));

  return components;
}

const DONE_TITLES = {
  ban: "Banimento concluído",
  unban: "Unban concluído",
  kick: "Expulsão concluída",
  mute: "Mute concluído",
  unmute: "Unmute concluído",
};

// Painel mostrado só depois que a ação foi concluída (sem cor, sem botões).
// executorId: staff que confirmou | extra: linha opcional (ex.: duração do mute)
function buildDonePanel({ action, userId, executorId, reason, avatarUrl = null, extra = null }) {
  const container = new ContainerBuilder();
  const display = (content) => new TextDisplayBuilder().setContent(content);

  container.addTextDisplayComponents(
    display(`## <:hammer:1584707389331087522> ${DONE_TITLES[action] ?? "Ação concluída"}`),
    display(extra ? `Ação realizada com sucesso\n-# ${extra}` : "Ação realizada com sucesso")
  );
  container.addSeparatorComponents(new SeparatorBuilder());

  addTexts(container, [`<:member:1584707391277244617> **Usuário**\n<@${userId}>\n-# **ID:** ${userId}`], avatarUrl);

  const motivo = String(reason ?? "").trim() || "Não inserido";
  const quoted = motivo
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
  container.addTextDisplayComponents(display(`<:hashtag:1584707387447578665> **Motivo**\n${quoted}`));

  const now = Math.floor(Date.now() / 1000);
  container.addTextDisplayComponents(display(`**Executor**\n<@${executorId}> · <t:${now}:f>`));

  return [container];
}

// avatarUrl: foto do usuário alvo (opcional).
function buildResultPanel(text, avatarUrl = null) {
  const container = new ContainerBuilder();
  addTexts(container, [text], avatarUrl);
  return [container];
}

module.exports = { buildConfirmPanel, buildDonePanel, buildResultPanel };
