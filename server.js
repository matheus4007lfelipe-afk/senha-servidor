const { Server } = require("socket.io");

const port = process.env.PORT || 3000;
const io = new Server(port, {
  cors: { origin: "*" }
});

const rooms = new Map();

function generateCode() {
  return Math.random().toString(36).substring(2, 6).toUpperCase();
}

function evaluateGuess(guess, secret) {
  let bulls = 0, cows = 0;
  for (let i = 0; i < guess.length; i++) {
    if (guess[i] === secret[i]) bulls++;
    else if (secret.includes(guess[i])) cows++;
  }
  return { bulls, cows };
}

io.on("connection", (socket) => {
  socket.on("room:create", ({ digits, playerName }) => {
    const roomCode = generateCode();
    rooms.set(roomCode, {
      code: roomCode,
      digits,
      players: [{ id: socket.id, name: playerName, secret: null }],
      turnIndex: 0
    });
    socket.join(roomCode);
    socket.emit("room:created", { roomCode, digits });
  });

  socket.on("room:join", ({ roomCode, playerName }) => {
    const room = rooms.get(roomCode);
    if (!room) return socket.emit("room:error", { message: "Sala não encontrada." });
    if (room.players.length >= 2) return socket.emit("room:error", { message: "A sala já está cheia." });

    room.players.push({ id: socket.id, name: playerName, secret: null });
    socket.join(roomCode);

    const [p1, p2] = room.players;
    io.to(p1.id).emit("room:ready_for_secrets", { roomCode, digits: room.digits, opponentName: p2.name });
    io.to(p2.id).emit("room:ready_for_secrets", { roomCode, digits: room.digits, opponentName: p1.name });
  });

  socket.on("room:set_secret", ({ roomCode, secret }) => {
    const room = rooms.get(roomCode);
    if (!room) return;
    const player = room.players.find(p => p.id === socket.id);
    if (player) player.secret = secret;

    if (room.players.length === 2 && room.players.every(p => p.secret)) {
      io.to(roomCode).emit("game:start", { firstTurnId: room.players[0].id });
    }
  });

  socket.on("guess:submit", ({ roomCode, guess }) => {
    const room = rooms.get(roomCode);
    if (!room) return;
    const attackerIdx = room.players.findIndex(p => p.id === socket.id);
    if (attackerIdx !== room.turnIndex) return;

    const defenderIdx = attackerIdx === 0 ? 1 : 0;
    const attacker = room.players[attackerIdx];
    const defender = room.players[defenderIdx];

    const { bulls, cows } = evaluateGuess(guess, defender.secret);

    socket.emit("guess:your_result", { guess, bulls, cows });
    io.to(defender.id).emit("guess:opponent_move", { guess, bulls, cows });

    if (bulls === room.digits) {
      io.to(attacker.id).emit("game:over", {
        winnerId: attacker.id,
        reason: `Você descobriu a senha de ${defender.name}!`,
        opponentSecret: defender.secret
      });
      io.to(defender.id).emit("game:over", {
        winnerId: attacker.id,
        reason: `${attacker.name} descobriu sua senha primeiro!`,
        opponentSecret: attacker.secret
      });
      rooms.delete(roomCode);
      return;
    }

    room.turnIndex = defenderIdx;
  });

  const handleLeave = (roomCode) => {
    const room = rooms.get(roomCode);
    if (!room) return;
    const other = room.players.find(p => p.id !== socket.id);
    if (other) {
      io.to(other.id).emit("game:over", {
        winnerId: other.id,
        reason: "O adversário abandonou a partida.",
        opponentSecret: room.players.find(p => p.id === socket.id)?.secret || "????"
      });
    }
    rooms.delete(roomCode);
  };

  socket.on("room:leave", ({ roomCode }) => handleLeave(roomCode));
  socket.on("disconnect", () => {
    for (const [code, room] of rooms.entries()) {
      if (room.players.some(p => p.id === socket.id)) handleLeave(code);
    }
  });
});

console.log("Servidor SENHA Multiplayer rodando...");
