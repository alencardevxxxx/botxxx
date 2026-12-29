// Busca de convites compartilhada: quem pede ao mesmo tempo (ex.: sorteio e /convites na mesma
// entrada de membro) divide uma única requisição ao Discord, o que evita erro 429.
const DELAY_MS = 300;
const waiting = new Map(); // guildId -> Promise ainda não enviada

function fetchGuildInvites(guild) {
  let next = waiting.get(guild.id);
  if (!next) {
    next = new Promise((resolve) => setTimeout(resolve, DELAY_MS)).then(() => {
      // a partir daqui o pedido saiu: quem chegar depois faz uma busca nova, para não receber dado velho
      waiting.delete(guild.id);
      return guild.invites.fetch();
    });
    waiting.set(guild.id, next);
  }
  return next;
}

module.exports = { fetchGuildInvites };
