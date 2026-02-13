const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Serve static files from 'public' directory
app.use(express.static(path.join(__dirname, 'public')));

// Game State Storage
const rooms = {};

function generateRoomCode() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let code = '';
    for (let i = 0; i < 4; i++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
}

io.on('connection', (socket) => {
    console.log('User connected:', socket.id);
    let currentRoom = null;

    socket.on('create_room', (data) => {
        const code = generateRoomCode();
        const playerName = (data && data.name) ? data.name : 'Player 1';
        rooms[code] = {
            host: socket.id,
            players: [{ id: socket.id, name: playerName, money: 1000, bet: 0 }],
            gameState: 'waiting', // waiting, betting, recurring, result
            turnIndex: 0,
            dealerIndex: 0
        };
        currentRoom = code;
        socket.join(code);
        socket.emit('room_created', code);
        io.to(code).emit('update_players', rooms[code].players);
    });

    socket.on('join_room', (data) => {
        const code = data.code ? data.code : data; // Support object or string
        const name = data.name ? data.name : `Player ${rooms[code] ? rooms[code].players.length + 1 : '?'}`;

        if (rooms[code] && rooms[code].gameState === 'waiting') {
            if (rooms[code].players.length >= 4) { // Increased to 4
                socket.emit('error', 'Room is full');
                return;
            }
            currentRoom = code;
            socket.join(code);

            rooms[code].players.push({
                id: socket.id,
                name: name,
                money: 1000,
                bet: 0
            });

            socket.emit('room_joined', { roomCode: code, playerId: socket.id, hostId: rooms[code].host });
            io.to(code).emit('update_players', rooms[code].players);
        } else {
            socket.emit('error', 'Room not found or game already started');
        }
    });

    socket.on('start_game', (data) => {
        if (currentRoom && rooms[currentRoom].host === socket.id) {
            const targetCount = (data && data.targetCount) ? parseInt(data.targetCount) : 4;

            // Fill with CPU if less than target players
            let cpuCount = 1;
            while (rooms[currentRoom].players.length < targetCount && rooms[currentRoom].players.length < 4) {
                rooms[currentRoom].players.push({
                    id: `cpu_${Date.now()}_${cpuCount}`,
                    name: `CPU ${cpuCount}`,
                    isCpu: true,
                    money: 1000,
                    bet: 0
                });
                cpuCount++;
            }

            rooms[currentRoom].gameState = 'playing';

            // Re-find dealer index based on sorted array (or just reset to 0)
            rooms[currentRoom].dealerIndex = 0;
            rooms[currentRoom].turnIndex = 0;

            io.to(currentRoom).emit('game_start', {
                roomCode: currentRoom,
                hostId: rooms[currentRoom].host,
                dealerIndex: rooms[currentRoom].dealerIndex,
                players: rooms[currentRoom].players
            });
        }
    });

    socket.on('game_reset', () => {
        if (currentRoom && rooms[currentRoom].host === socket.id) {
            rooms[currentRoom].gameState = 'waiting';

            // Remove CPUs
            rooms[currentRoom].players = rooms[currentRoom].players.filter(p => !p.isCpu);

            rooms[currentRoom].players.forEach(p => {
                p.money = 1000;
                p.bet = 0;
            });

            io.to(currentRoom).emit('reset_to_lobby');
            io.to(currentRoom).emit('update_players', rooms[currentRoom].players);
        }
    });

    socket.on('disconnect', () => {
        if (currentRoom && rooms[currentRoom]) {
            rooms[currentRoom].players = rooms[currentRoom].players.filter(p => p.id !== socket.id);
            if (rooms[currentRoom].players.length === 0) {
                delete rooms[currentRoom];
            } else {
                io.to(currentRoom).emit('update_players', rooms[currentRoom].players);
                // If host left, maybe assign new host? For now, simplified.
            }
        }
    });

    // --- Gameplay Events ---

    socket.on('dice_update', (data) => {
        // Broadcast physics data from Host to others
        socket.to(currentRoom).emit('dice_update', data);
    });

    socket.on('roll_start', () => {
        socket.to(currentRoom).emit('roll_start');
    });

    socket.on('update_ui', (data) => {
        socket.to(currentRoom).emit('update_ui', data);
    });

    socket.on('show_message', (data) => {
        socket.to(currentRoom).emit('show_message', data);
    });

    socket.on('trigger_turn', (data) => {
        io.to(data.playerId).emit('show_controls');
    });

    socket.on('action_roll', () => {
        // Client clicked roll, tell host to simulate
        if (currentRoom && rooms[currentRoom]) {
            io.to(rooms[currentRoom].host).emit('client_roll_request', { playerId: socket.id });
        }
    });

    // --- Betting Phase ---
    socket.on('start_betting', () => {
        if (currentRoom) {
            rooms[currentRoom].gameState = 'betting';
            io.to(currentRoom).emit('start_betting_phase');
        }
    });

    socket.on('place_bet', (amount) => {
        if (currentRoom && rooms[currentRoom]) {
            // Forward to Host to track
            io.to(rooms[currentRoom].host).emit('player_bet', { playerId: socket.id, amount: amount });
        }
    });

    // --- Chat System ---
    socket.on('chat_message', (data) => {
        if (currentRoom) {
            // Broadcast to everyone in room including sender (simplifies client logic)
            io.to(currentRoom).emit('chat_message', data);
        }
    });
});



const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});
