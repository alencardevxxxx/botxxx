const { AuditLogEvent } = require("discord.js");
const { activeCategory, deliver } = require("./send");
const { findAudit } = require("./audit");
const { code, userChip, executorChip, roleMentions, stamp, humanDuration, field, group } = require("./format");
const { consumeRoleChange, getCommandExit, isMassUnban } = require("./suppress");
const { aboveBot, isBotRole } = require("./botRole");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

module.exports = [
  // Banimento
  {
    name: "guildBanAdd",
    async execute(ban) {
      const { guild, user } = ban;
      const cfg = await activeCategory(guild, "banimentos", user.bot);
      if (!cfg) return;

      const entry = await findAudit(guild, AuditLogEvent.MemberBanAdd, user.id);
      await deliver(guild, cfg, {
        title: "Membro banido",
        thumbnail: user.displayAvatarURL(),
        items: [
          group("Usuário", [userChip(user)]),
          group("Detalhes", [field("Motivo", entry?.reason ?? ban.reason ?? "Não informado")]),
          field("Por", executorChip(entry)),
        ],
      });
    },
  },

  // Desbanimento
  {
    name: "guildBanRemove",
    async execute(ban) {
      const { guild, user } = ban;
      if (isMassUnban(guild.id)) return; // desbanimento em massa: o comando envia um log único
      const cfg = await activeCategory(guild, "banimentos", user.bot);
      if (!cfg) return;

      const entry = await findAudit(guild, AuditLogEvent.MemberBanRemove, user.id);
      await deliver(guild, cfg, {
        title: "Membro desbanido",
        thumbnail: user.displayAvatarURL(),
        items: [
          group("Usuário", [userChip(user)]),
          group("Detalhes", [field("Motivo", entry?.reason ?? "Não informado")]),
          field("Por", executorChip(entry)),
        ],
      });
    },
  },

  // Castigos (timeout) e cargos de membros
  {
    name: "guildMemberUpdate",
    async execute(oldMember, newMember) {
      const { guild } = newMember;
      const user = newMember.user;

      // Kick/ban feito pelo comando: nenhum log de cargo ou castigo desse membro
      if (getCommandExit(guild.id, user.id)) return;

      // ----- castigo aplicado / removido -----
      const eventTime = Date.now(); // a duração é medida já na chegada do evento (a busca na auditoria demora)
      const before = oldMember.communicationDisabledUntilTimestamp ?? null;
      const after = newMember.communicationDisabledUntilTimestamp ?? null;
      const punished = after && after > Date.now();
      const changed = before !== after;

      if (!oldMember.partial && changed && (punished || (before && before > Date.now()))) {
        const cfg = await activeCategory(guild, "castigos", user.bot);
        if (cfg) {
          const entry = await findAudit(guild, AuditLogEvent.MemberUpdate, user.id, {
            match: (e) => e.changes?.some((c) => c.key === "communication_disabled_until"),
          });
          const reason = entry?.reason ?? "Não informado";

          const details = punished
            ? [
                field("Duração", code(humanDuration(after - eventTime))),
                field("Expira", stamp(after, "R")),
                field("Motivo", reason),
              ]
            : [field("Motivo", reason)];

          await deliver(guild, cfg, {
            title: punished ? "Membro silenciado" : "Silenciamento removido",
            thumbnail: user.displayAvatarURL(),
            items: [group("Usuário", [userChip(user)]), group("Detalhes", details), field("Por", executorChip(entry))],
          });
        }
      }

      // ----- cargos adicionados / removidos -----
      if (oldMember.partial) return;
      // Mudanças feitas pelo painel n!groles têm log próprio (utils/logs/panelRoles.js), então saem daqui
      const added = newMember.roles.cache.filter(
        (r) => !aboveBot(guild, r) && !isBotRole(r) && !oldMember.roles.cache.has(r.id) && !consumeRoleChange(guild.id, user.id, r.id, "add")
      );
      let removed = oldMember.roles.cache.filter(
        (r) => !aboveBot(guild, r) && !isBotRole(r) && !newMember.roles.cache.has(r.id) && !consumeRoleChange(guild.id, user.id, r.id, "rem")
      );
      if (!added.size && !removed.size) return;

      const cfg = await activeCategory(guild, "cargos");
      if (!cfg) return;

      // Cargo excluído sai de todo mundo que o tinha: espera o Discord confirmar a exclusão e ignora essas remoções
      // (a exclusão já tem o log "Cargo excluído")
      if (removed.size) {
        await sleep(2500);
        removed = removed.filter((r) => guild.roles.cache.has(r.id));
        if (!added.size && !removed.size) return;
      }

      // Cargos gerenciados (booster, assinaturas, cargos vinculados) são dados pelo próprio Discord
      for (const automatic of [false, true]) {
        const plus = added.filter((r) => r.managed === automatic);
        const minus = removed.filter((r) => r.managed === automatic);
        if (!plus.size && !minus.size) continue;

        // O Discord não registra essas mudanças na auditoria, então nem procura
        const entry = automatic ? null : await findAudit(guild, AuditLogEvent.MemberRoleUpdate, user.id);
        if (entry?.executor?.bot && cfg.ignoreBots) continue;

        // Todos os cargos da mesma alteração vão num log só
        const title = plus.size && minus.size ? "Cargos alterados" : plus.size ? "Cargo adicionado" : "Cargo removido";

        await deliver(guild, cfg, {
          title,
          thumbnail: user.displayAvatarURL(),
          items: [
            group("Membro", [userChip(user)]),
            plus.size && field("Cargos adicionados", roleMentions(plus.values())),
            minus.size && field("Cargos removidos", roleMentions(minus.values())),
            field("Por", automatic ? code("Discord (automático)") : executorChip(entry)),
          ],
        });
      }
    },
  },
];
