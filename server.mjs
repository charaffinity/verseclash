import 'dotenv/config';
import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import fs from 'fs';
import path from 'path';
import { GoogleGenAI } from '@google/genai';

const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
  : null;

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer);

app.use(express.static(path.resolve('./public')));
app.get('/api/leaderboard', (req, res) => {
  res.json(getTopCombos());
});


// Load V1 Decks
const scenarios = JSON.parse(fs.readFileSync(path.resolve('./data/scenarios.json'), 'utf-8'));
const nerfs = JSON.parse(fs.readFileSync(path.resolve('./data/nerfs.json'), 'utf-8'));
const COMBOS_PATH = path.resolve('./data/combos.json');
let comboLeaderboard = [];
try {
  comboLeaderboard = JSON.parse(fs.readFileSync(COMBOS_PATH, 'utf-8'));
} catch {
  comboLeaderboard = [];
}

function saveCombos() {
  fs.writeFileSync(COMBOS_PATH, JSON.stringify(comboLeaderboard, null, 2), 'utf-8');
}

function getTopCombos() {
  return [...comboLeaderboard]
    .sort((a, b) => (b.up - b.down) - (a.up - a.down) || b.up - a.up)
    .slice(0, 50);
}

const characters = JSON.parse(fs.readFileSync(path.resolve('./data/characters.json'), 'utf-8'));
const systems = JSON.parse(fs.readFileSync(path.resolve('./data/systems.json'), 'utf-8'));
app.get('/api/stats', (req, res) => {
  const uniqueVerses = new Set(characters.map((c) => c.verse)).size;
  res.json({
    verses: uniqueVerses,
    characters: characters.length,
    systems: systems.length,
  });
});
function escHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

app.get('/clash', (req, res) => {
  const {
    r = '1',
    arena = 'Random Arena',
    n1 = 'Corner 1',
    c1 = 'Fighter 1',
    s1 = 'None',
    h1 = 'None',
    n2 = 'Corner 2',
    c2 = 'Fighter 2',
    s2 = 'None',
    h2 = 'None',
    w = '',
    v = '',
  } = req.query;

  const p1Badge = w === 'p1' ? ' 🏆' : '';
  const p2Badge = w === 'p2' ? ' 🏆' : '';
  const title = `⚔️ ${c1}${p1Badge} vs ${c2}${p2Badge} — Round ${r}`;

  const descLines = [
    `🏟️ Arena: ${arena}`,
    `🔴 ${n1}: ${c1} | ${s1} | Nerf: ${h1}`,
    `🔵 ${n2}: ${c2} | ${s2} | Nerf: ${h2}`,
  ];
  if (v) descLines.push(`⚖️ AI Judge: ${v}`);
  const description = descLines.join('\n');

  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${escHtml(title)} | VerseClash</title>
  <meta name="theme-color" content="#f59e0b" />
  <meta property="og:site_name" content="VERSECLASH — Click to Play" />
  <meta property="og:title" content="${escHtml(title)}" />
  <meta property="og:description" content="${escHtml(description)}" />
  <meta property="og:type" content="website" />
  <meta property="og:url" content="https://verseclash.me/" />
  <meta http-equiv="refresh" content="0;url=/" />
  <script>window.location.replace("/");</script>
</head>
<body style="background:#020617;color:#f8fafc;font-family:sans-serif;padding:2rem;">
  <p>Redirecting to <a href="/" style="color:#fbbf24;">VerseClash</a>...</p>
</body>
</html>`);
});

const rooms = new Map();

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function shuffle(array) {
  const copy = [...array];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function createRoom(hostId, hostName, tierFilter = 'ALL', drawMode = 'RANDOM') {
  const code = generateRoomCode();
  const filteredChars = tierFilter === 'ALL'
    ? characters
    : characters.filter((c) => c.tier === tierFilter);

  const room = {
    code,
    hostId,
    tierFilter,
    drawMode,
    aiEnabled: true,
    players: [{ id: hostId, name: hostName, score: 0 }],
    spectators: [],
    charDeck: shuffle(filteredChars),
    sysDeck: shuffle(systems),
    scenDeck: shuffle(scenarios),
    nerfDeck: shuffle(nerfs),
    phase: 'LOBBY', // LOBBY | CLASH | VOTING | RESULT
    round: 0,
    matchup: {
      p1: null, // { id, name, charCard, sysCard }
      p2: null,
    },
    votes: {}, // voterId -> 'p1' | 'p2'
    timer: 0,
    timerInterval: null,
    winnerSide: null,
  };

  rooms.set(code, room);
  return room;
}

function drawCard(room, type) {
  if (type === 'char') {
    if (room.charDeck.length === 0) {
      const pool = room.tierFilter === 'ALL'
        ? characters
        : characters.filter((c) => c.tier === room.tierFilter);
      room.charDeck = shuffle(pool);
    }
    return room.charDeck.pop();
  } else if (type === 'sys') {
    if (room.sysDeck.length === 0) {
      room.sysDeck = shuffle(systems);
    }
    return room.sysDeck.pop();
  } else if (type === 'nerf') {
    if (!room.nerfDeck || room.nerfDeck.length === 0) {
      room.nerfDeck = shuffle(nerfs);
    }
    return room.nerfDeck.pop();
  } else {
    if (room.scenDeck.length === 0) {
      room.scenDeck = shuffle(scenarios);
    }
    return room.scenDeck.pop();
  }
}

function sanitizeRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    tierFilter: room.tierFilter,
    drawMode: room.drawMode,
    aiEnabled: room.aiEnabled,
    players: room.players,
    spectators: room.spectators,
    phase: room.phase,
    round: room.round,
    matchup: room.matchup,
    voteCounts: {
      p1: Object.values(room.votes).filter((v) => v === 'p1').length,
      p2: Object.values(room.votes).filter((v) => v === 'p2').length,
    },
    timer: room.timer,
    winnerSide: room.winnerSide,
    topCombos: getTopCombos(),
  };
}

function startTimer(room, seconds, onComplete) {
  clearInterval(room.timerInterval);
  room.timer = seconds;
  io.to(room.code).emit('timer_tick', room.timer);

  room.timerInterval = setInterval(() => {
    room.timer -= 1;
    io.to(room.code).emit('timer_tick', room.timer);
    if (room.timer <= 0) {
      clearInterval(room.timerInterval);
      if (onComplete) onComplete();
    }
  }, 1000);
}

function startNextRound(room) {
  if (room.players.length < 2) return;
  clearInterval(room.timerInterval);

  room.round += 1;
  room.phase = 'CLASH';
  room.votes = {};
  room.winnerSide = null;

  // Rotate fighters fairly across rounds
  const idx1 = ((room.round - 1) * 2) % room.players.length;
  const idx2 = (idx1 + 1) % room.players.length;

  const player1 = room.players[idx1];
  const player2 = room.players[idx2];

  room.matchup = {
    p1: { id: player1.id, name: player1.name, charCard: null, sysCard: null, nerfCard: null, draftOptions: null },
    p2: { id: player2.id, name: player2.name, charCard: null, sysCard: null, nerfCard: null, draftOptions: null },
    scenarioCard: null,
    aiVerdict: null,
  };


  io.to(room.code).emit('room_update', sanitizeRoom(room));
  io.to(room.code).emit('chat_message', {
    system: true,
    text: `⚔️ Round ${room.round}: ${player1.name} vs ${player2.name}! Flip your decks!`,
  });
}

io.on('connection', (socket) => {
  socket.on('create_room', ({ name, tierFilter, drawMode }) => {
    const cleanName = (name || 'Fighter').trim().slice(0, 16);
    const room = createRoom(socket.id, cleanName, tierFilter, drawMode || 'RANDOM');
    socket.join(room.code);
    socket.data.roomCode = room.code;
    socket.emit('room_joined', { playerId: socket.id, room: sanitizeRoom(room) });
  });

    socket.on('join_room', ({ code, name, asSpectator }) => {
    const roomCode = (code || '').trim().toUpperCase();
    const room = rooms.get(roomCode);
    if (!room) {
      return socket.emit('error_msg', 'Room not found! Check the 4-letter code.');
    }
    const cleanName = (name || (asSpectator ? 'Spectator' : 'Fighter')).trim().slice(0, 16);
    socket.join(room.code);
    socket.data.roomCode = room.code;

    if (asSpectator) {
      room.spectators.push({ id: socket.id, name: cleanName });
      socket.emit('room_joined', { playerId: socket.id, room: sanitizeRoom(room) });
      io.to(room.code).emit('room_update', sanitizeRoom(room));
      io.to(room.code).emit('chat_message', { system: true, text: `👁️ ${cleanName} joined as a spectator!` });

    } else {
      room.players.push({ id: socket.id, name: cleanName, score: 0 });
      socket.emit('room_joined', { playerId: socket.id, room: sanitizeRoom(room) });
      io.to(room.code).emit('room_update', sanitizeRoom(room));
      io.to(room.code).emit('chat_message', { system: true, text: `🔥 ${cleanName} entered the arena!` });
    }
  });
  socket.on('toggle_spectator', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return;
    if (room.phase !== 'LOBBY' && (room.matchup.p1?.id === socket.id || room.matchup.p2?.id === socket.id)) {
      return socket.emit('error_msg', 'Finish your current clash before switching to Spectator!');
    }

    const pIdx = room.players.findIndex((p) => p.id === socket.id);
    if (pIdx !== -1) {
      const [player] = room.players.splice(pIdx, 1);
      room.spectators.push({ id: player.id, name: player.name });
      io.to(room.code).emit('chat_message', { system: true, text: `👁️ ${player.name} moved to Spectators.` });
    } else {
      const sIdx = room.spectators.findIndex((s) => s.id === socket.id);
      if (sIdx !== -1) {
        const [spec] = room.spectators.splice(sIdx, 1);
        room.players.push({ id: spec.id, name: spec.name, score: 0 });
        io.to(room.code).emit('chat_message', { system: true, text: `⚔️ ${spec.name} joined the Fighter Pool!` });
      }
    }
    io.to(room.code).emit('room_update', sanitizeRoom(room));
  });


  socket.on('start_game', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.hostId !== socket.id) return;
    if (room.players.length < 2) {
      return socket.emit('error_msg', 'Need at least 2 players to start!');
    }
    startNextRound(room);
  });

    socket.on('request_draft', ({ deckType }) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.phase !== 'CLASH') return;

    const side = room.matchup.p1?.id === socket.id ? 'p1' : room.matchup.p2?.id === socket.id ? 'p2' : null;
    if (!side) return;

    const fighter = room.matchup[side];
    if (fighter.draftOptions) return;

    // MODE A: PURE RANDOM FLIP (INSTANT)
    if (room.drawMode === 'RANDOM') {
      if (deckType === 'char' && !fighter.charCard) {
        fighter.charCard = drawCard(room, 'char');
      } else if (deckType === 'sys' && fighter.charCard && !fighter.sysCard) {
        fighter.sysCard = drawCard(room, 'sys');
      } else if (deckType === 'nerf' && fighter.sysCard && !fighter.nerfCard) {
        fighter.nerfCard = drawCard(room, 'nerf');
      }
      io.to(room.code).emit('room_update', sanitizeRoom(room));

      const allFlipped =
        room.matchup.p1.charCard && room.matchup.p1.sysCard && room.matchup.p1.nerfCard &&
        room.matchup.p2.charCard && room.matchup.p2.sysCard && room.matchup.p2.nerfCard;

      if (allFlipped && room.timer === 0) {
        if (!room.matchup.scenarioCard) {
          room.matchup.scenarioCard = drawCard(room, 'scen');
        }
        io.to(room.code).emit('room_update', sanitizeRoom(room));
        io.to(room.code).emit('chat_message', {
          system: true,
          text: `🏟️ ARENA SCENARIO: "${room.matchup.scenarioCard.name}"! 90 seconds to debate!`,
        });
        startTimer(room, 90, () => {
          room.phase = 'VOTING';
          io.to(room.code).emit('room_update', sanitizeRoom(room));
          io.to(room.code).emit('chat_message', {
            system: true,
            text: '🗳️ Debate over! Cast your votes now!',
          });
        });
      }
      return;
    }

    // MODE B: 1-OF-3 DRAFT POP-UP
    if (deckType === 'char' && !fighter.charCard) {
      fighter.draftOptions = {
        deckType: 'char',
        cards: [drawCard(room, 'char'), drawCard(room, 'char'), drawCard(room, 'char')],
      };
      io.to(room.code).emit('room_update', sanitizeRoom(room));
    } else if (deckType === 'sys' && fighter.charCard && !fighter.sysCard) {
      fighter.draftOptions = {
        deckType: 'sys',
        cards: [drawCard(room, 'sys'), drawCard(room, 'sys'), drawCard(room, 'sys')],
      };
      io.to(room.code).emit('room_update', sanitizeRoom(room));
    } else if (deckType === 'nerf' && fighter.sysCard && !fighter.nerfCard) {
      fighter.draftOptions = {
        deckType: 'nerf',
        cards: [drawCard(room, 'nerf'), drawCard(room, 'nerf'), drawCard(room, 'nerf')],
    };
      io.to(room.code).emit('room_update', sanitizeRoom(room));
    }
  });


  socket.on('select_draft', ({ index }) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.phase !== 'CLASH') return;

    const side = room.matchup.p1?.id === socket.id ? 'p1' : room.matchup.p2?.id === socket.id ? 'p2' : null;
    if (!side) return;

    const fighter = room.matchup[side];
    if (!fighter.draftOptions) return;

    const chosen = fighter.draftOptions.cards[index];
    if (!chosen) return;

    if (fighter.draftOptions.deckType === 'char') {
      fighter.charCard = chosen;
    } else if (fighter.draftOptions.deckType === 'sys') {
      fighter.sysCard = chosen;
    } else if (fighter.draftOptions.deckType === 'nerf') {
      fighter.nerfCard = chosen;
    }
    fighter.draftOptions = null;
    io.to(room.code).emit('room_update', sanitizeRoom(room));

    const allFlipped =
      room.matchup.p1.charCard &&
      room.matchup.p1.sysCard &&
      room.matchup.p1.nerfCard &&
      room.matchup.p2.charCard &&
      room.matchup.p2.sysCard &&
      room.matchup.p2.nerfCard;

    if (allFlipped && room.timer === 0) {
      if (!room.matchup.scenarioCard) {
        room.matchup.scenarioCard = drawCard(room, 'scen');
      }
      io.to(room.code).emit('room_update', sanitizeRoom(room));
      io.to(room.code).emit('chat_message', {
        system: true,
        text: `🏟️ ARENA SCENARIO: "${room.matchup.scenarioCard.name}"! 90 seconds to debate!`,
      });
      startTimer(room, 90, () => {
        room.phase = 'VOTING';
        io.to(room.code).emit('room_update', sanitizeRoom(room));
        io.to(room.code).emit('chat_message', {
          system: true,
          text: '🗳️ Debate over! Cast your votes now!',
        });
      });
    }
  });




  socket.on('reveal_scenario', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.phase !== 'CLASH') return;
    if (room.matchup.scenarioCard) return;

    room.matchup.scenarioCard = drawCard(room, 'scen');
    io.to(room.code).emit('room_update', sanitizeRoom(room));
    io.to(room.code).emit('chat_message', {
      system: true,
      text: `🏟️ ARENA SCENARIO REVEALED: "${room.matchup.scenarioCard.name}"!`,
    });
  });

  socket.on('force_vote_phase', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.hostId !== socket.id || room.phase !== 'CLASH') return;
    clearInterval(room.timerInterval);
    room.timer = 0;
    room.phase = 'VOTING';
    io.to(room.code).emit('room_update', sanitizeRoom(room));
  });

    socket.on('cast_vote', ({ side }) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.phase !== 'VOTING') return;
    if (side !== 'p1' && side !== 'p2') return;

    room.votes[socket.id] = side;
    io.to(room.code).emit('room_update', sanitizeRoom(room));

    const voter = room.players.find((p) => p.id === socket.id);
    const targetName = room.matchup[side]?.name;
    if (voter && targetName) {
      io.to(room.code).emit('chat_message', {
        system: true,
        text: `🗳️ ${voter.name} voted for ${targetName}!`,
        }
      );
      }
  });
    socket.on('rate_combo', ({ side, vote }) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || !room.matchup[side]) return;
    if (vote !== 'up' && vote !== 'down') return;

    const fighter = room.matchup[side];
    if (!fighter.charCard || !fighter.sysCard) return;

    const comboKey = `${fighter.charCard.id}__${fighter.sysCard.id}`;
    let entry = comboLeaderboard.find((c) => c.key === comboKey);

    if (!entry) {
      entry = {
        key: comboKey,
        charName: fighter.charCard.name,
        charForm: fighter.charCard.form,
        verse: fighter.charCard.verse,
        sysName: fighter.sysCard.name,
        creator: fighter.name,
        up: 0,
        down: 0,
        voters: {},
      };
      comboLeaderboard.push(entry);
    }

    const prevVote = entry.voters[socket.id];

    if (prevVote === vote) {
      // Clicking the same button again removes their vote
      delete entry.voters[socket.id];
      if (vote === 'up') entry.up = Math.max(0, entry.up - 1);
      if (vote === 'down') entry.down = Math.max(0, entry.down - 1);
    } else {
      // Switching vote or casting a new vote
      if (prevVote === 'up') entry.up = Math.max(0, entry.up - 1);
      if (prevVote === 'down') entry.down = Math.max(0, entry.down - 1);

      entry.voters[socket.id] = vote;
      if (vote === 'up') entry.up += 1;
      if (vote === 'down') entry.down += 1;
    }

    saveCombos();
    io.to(room.code).emit('room_update', sanitizeRoom(room));

  });
  socket.on('ask_ai_judge', async () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || !room.aiEnabled) return;
    if (!room.matchup.p1?.charCard || !room.matchup.p2?.charCard) return;
    if (room.matchup.aiVerdict) return; // Already generated

    if (!ai) {
      room.matchup.aiVerdict = '⚠️ AI Judge is disabled (GEMINI_API_KEY not set on server).';
      return io.to(room.code).emit('room_update', sanitizeRoom(room));
    }

    room.matchup.aiVerdict = '⏳ Analyzing cross-verse hax, stats, and scenario rules...';
    io.to(room.code).emit('room_update', sanitizeRoom(room));

    const p1 = room.matchup.p1;
    const p2 = room.matchup.p2;
    const sc = room.matchup.scenarioCard;

    const prompt = `You are an expert anime power-scaling judge for a party card game called VerseClash. Analyze this matchup objectively and entertainingly in under 130 words:

CORNER 1 (${p1.name}):
- Fighter: ${p1.charCard.name} (${p1.charCard.form} from ${p1.charCard.verse}, Tier ${p1.charCard.tier})
- Base Kit: ${p1.charCard.kit.join('; ')}
- Attached Power System: ${p1.sysCard?.name || 'None'} — ${p1.sysCard?.mechanic || ''} (Drawback: ${p1.sysCard?.drawback || 'None'})
- Personal Handicap/Nerf: ${p1.nerfCard?.name || 'None'} — ${p1.nerfCard?.penalty || ''}

CORNER 2 (${p2.name}):
- Fighter: ${p2.charCard.name} (${p2.charCard.form} from ${p2.charCard.verse}, Tier ${p2.tier})
- Base Kit: ${p2.charCard.kit.join('; ')}
- Attached Power System: ${p2.sysCard?.name || 'None'} — ${p2.sysCard?.mechanic || ''} (Drawback: ${p2.sysCard?.drawback || 'None'})
- Personal Handicap/Nerf: ${p2.nerfCard?.name || 'None'} — ${p2.nerfCard?.penalty || ''}

ARENA SCENARIO: ${sc ? `${sc.name} — ${sc.effect}` : 'Standard Neutral Arena'}

Format your response strictly as 3 short bullet points:
• Key Interaction: (How the power systems and base kits clash)
• Scenario Factor: (How the arena rule helps or nerfs each fighter)
• AI Verdict: (Declare the winner clearly and why)`;

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
      });
      room.matchup.aiVerdict = response.text;
    } catch (err) {
      room.matchup.aiVerdict = `❌ AI Judge failed to respond: ${err.message}`;
    }

    io.to(room.code).emit('room_update', sanitizeRoom(room));
  });

    socket.on('finish_voting', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.hostId !== socket.id || room.phase !== 'VOTING') return;

    const p1Votes = Object.values(room.votes).filter((v) => v === 'p1').length;
    const p2Votes = Object.values(room.votes).filter((v) => v === 'p2').length;

    room.phase = 'RESULT';
    if (p1Votes > p2Votes) {
      room.winnerSide = 'p1';
      const p = room.players.find((pl) => pl.id === room.matchup.p1.id);
      if (p) p.score += 1;
    } else if (p2Votes > p1Votes) {
      room.winnerSide = 'p2';
      const p = room.players.find((pl) => pl.id === room.matchup.p2.id);
      if (p) p.score += 1;
    } else {
      room.winnerSide = 'TIE';
    }

    io.to(room.code).emit('room_update', sanitizeRoom(room));
  });

  socket.on('next_round', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || room.hostId !== socket.id) return;
    startNextRound(room);
  });

  socket.on('send_chat', (msg) => {
    const room = rooms.get(socket.data.roomCode);
    if (!room || !msg || !msg.trim()) return;
    const sender = room.players.find((p) => p.id === socket.id);
    io.to(room.code).emit('chat_message', {
      system: false,
      sender: sender ? sender.name : 'Spectator',
      text: msg.trim().slice(0, 200),
    });
  });

  socket.on('disconnect', () => {
    const room = rooms.get(socket.data.roomCode);
    if (!room) return;
    const leaving = room.players.find((p) => p.id === socket.id);
    room.players = room.players.filter((p) => p.id !== socket.id);

    if (room.players.length === 0) {
      clearInterval(room.timerInterval);
      rooms.delete(room.code);
      return;
    }

    if (room.hostId === socket.id) {
      room.hostId = room.players[0].id;
    }

    if (leaving) {
      io.to(room.code).emit('chat_message', { system: true, text: `${leaving.name} left the room.` });
    }
    io.to(room.code).emit('room_update', sanitizeRoom(room));
  });
});

const PORT = process.env.PORT || 3000;
httpServer.listen(PORT, () => {
  console.log(`🔥 VerseClash server running at http://localhost:${PORT}`);
});
