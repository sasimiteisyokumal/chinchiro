import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { SoundManager } from './audio.js';

export const PLAYERS = {
    USER: 0,
    OPP1: 1,
    OPP2: 2
};

export const HAND_TYPES = {
    PINZORO: { type: 'PINZORO', name: 'ピンゾロ (1-1-1)', mult: 5, strength: 100 },
    ARASHI: { type: 'ARASHI', name: 'アラシ (ゾロ目)', mult: 3, strength: 80 },
    SHIGORO: { type: 'SHIGORO', name: 'シゴロ (4-5-6)', mult: 2, strength: 70 },
    HIFUMI: { type: 'HIFUMI', name: 'ヒフミ (1-2-3)', mult: 2, strength: -1 },
    POINT: { type: 'POINT', name: '', mult: 1, strength: 0 },
    MENASHI: { type: 'MENASHI', name: '目なし', mult: 1, strength: -10 }
};

export class ChinchiroGame {
    constructor(socket, initialData) {
        this.socket = socket;
        this.money = [1000, 1000, 1000];
        this.bets = [0, 0, 0];
        this.lastHands = ["-", "-", "-"];

        // Multiplayer State
        this.isHost = false;
        this.myId = socket.id;
        this.players = [];
        this.turnIndex = 0; // Index in this.players array
        this.dealerIndex = 0;
        this.rollCount = 0;

        this.audio = new SoundManager();

        this.scene = null;
        this.world = null;
        this.dice = [];
        this.diceBodies = [];
        this.isRolling = false;
        this.rollStartTime = 0;

        this.ui = {
            hud: document.getElementById('hud'),
            controls: document.getElementById('controls'),
            betModal: document.getElementById('bet-modal'),
            message: document.getElementById('message-area'),
            rollBtn: document.getElementById('roll-btn'),
            dealerName: document.getElementById('dealer-name')
        };

        this.initThree();
        this.initCannon();
        this.setupNetworking();

        window.addEventListener('resize', () => {
            this.camera.aspect = window.innerWidth / window.innerHeight;
            this.camera.updateProjectionMatrix();
            this.renderer.setSize(window.innerWidth, window.innerHeight);
        });

        // Handle Initial Start Data
        if (initialData) {
            this.handleGameStart(initialData);
        }

        this.animate();
    }

    handleGameStart(data) {
        this.players = data.players;
        this.hostId = data.hostId;
        this.isHost = (this.hostId === this.socket.id); // Valid check now
        this.dealerIndex = data.dealerIndex;
        // Initial Money Sync
        this.money = this.players.map(p => p.money);
        this.updateScoreUI();

        if (this.isHost) {
            this.startRound();
        }
    }

    setupNetworking() {
        this.socket.on('game_start', (data) => {
            this.players = data.players;
            this.hostId = data.hostId;
            this.isHost = (this.hostId === this.socket.id);
            this.dealerIndex = data.dealerIndex;

            // Initial Money Setup (sync from server if needed, for now flat 1000)
            this.money = this.players.map(p => p.money);

            this.updateScoreUI();

            // Host starts the flow
            if (this.isHost) {
                this.startRound();
            }
        });

        this.socket.on('dice_update', (data) => {
            if (!this.isHost) {
                // Apply physics data from host
                data.forEach((d, i) => {
                    if (this.dice[i]) {
                        this.dice[i].position.set(d.p.x, d.p.y, d.p.z);
                        this.dice[i].quaternion.set(d.q.x, d.q.y, d.q.z, d.q.w);
                    }
                });
            }
        });

        this.socket.on('update_ui', (data) => {
            this.money = data.money;
            this.bets = data.bets;
            this.lastHands = data.lastHands;
            this.currentPlayer = data.currentPlayer; // index
            this.dealerIndex = data.dealerIndex;
            this.updateScoreUI();
        });

        this.socket.on('show_message', (data) => {
            this.showMessage(data.text, data.duration);
        });

        this.socket.on('show_controls', () => {
            this.ui.controls.style.display = 'flex';
            this.ui.rollBtn.disabled = false;
        });

        this.socket.on('client_roll_request', (data) => {
            if (this.isHost) {
                this.rollDice();
            }
        });

        this.socket.on('start_betting_phase', () => {
            this.startBettingPhase();
        });

        this.socket.on('player_bet', (data) => {
            if (this.isHost) {
                // Update local state
                const pIndex = this.players.findIndex(p => p.id === data.playerId);
                if (pIndex !== -1) {
                    this.bets[pIndex] = data.amount;
                    this.socket.emit('update_ui', {
                        money: this.money,
                        bets: this.bets,
                        lastHands: this.lastHands,
                        currentPlayer: -1,
                        dealerIndex: this.dealerIndex
                    });

                    // Check if all non-dealers (active) have bet
                    const nonDealers = this.players.filter((p, i) => i !== this.dealerIndex && !p.isCpu && this.money[i] > 0);
                    const allBet = nonDealers.every(p => {
                        const idx = this.players.indexOf(p);
                        return this.bets[idx] > 0;
                    });

                    if (allBet) {
                        // All humans placed bets. Handle CPUs now.
                        this.handleCpuBets();

                        setTimeout(() => {
                            // Proceed to game
                            this.setupTurnOrder();
                        }, 1000);
                    }
                }
            }
        });

        // Chat System
        this.socket.on('chat_message', (data) => {
            const chatHistory = document.getElementById('chat-history');
            const div = document.createElement('div');
            div.className = 'chat-msg';
            div.innerHTML = `<span class="chat-name">${data.name}:</span>${data.text}`;
            chatHistory.appendChild(div);
            chatHistory.scrollTop = chatHistory.scrollHeight;
        });

        this.socket.on('reset_to_lobby', () => {
            this.handleGameReset();
        });

        // Simple manual roll trigger
        this.ui.rollBtn.onclick = () => {
            // this.showMessage("Rolling requested...", 1000); // Removed debug
            if (this.isHost) {
                this.rollDice();
            } else {
                this.socket.emit('action_roll'); // Request roll
            }
            this.ui.controls.style.display = 'none';
        };

        // Chat Input Handler
        const chatInput = document.getElementById('chat-input');
        const chatSend = document.getElementById('chat-send');
        const sendChat = () => {
            const text = chatInput.value.trim();
            if (text) {
                const myName = this.players.find(p => p.id === this.socket.id)?.name || "Guest";
                this.socket.emit('chat_message', { name: myName, text: text });
                chatInput.value = '';
            }
        };
        chatSend.onclick = sendChat;
        chatInput.onkeydown = (e) => { if (e.key === 'Enter') sendChat(); };
    }

    setupTurnOrder() {
        // Find next player (Dealer + 1, skipping eliminated)
        let nextIndex = (this.dealerIndex + 1) % this.players.length;
        let count = 0;
        while (this.money[nextIndex] <= 0 && count < this.players.length) {
            nextIndex = (nextIndex + 1) % this.players.length;
            count++;
        }
        // If all players are eliminated except dealer, or all eliminated, this needs to be handled by game over.
        // For now, assume at least one player can play.
        this.turnIndex = nextIndex;
        this.firstPlayerIndex = nextIndex; // Store the first player of this round
        this.proposeTurn();
    }

    handleCpuBets() {
        this.players.forEach((p, i) => {
            if (p.isCpu && i !== this.dealerIndex && this.money[i] > 0) {
                // Random bet 100-300 (capped at current money)
                const bet = Math.min(this.money[i], Math.floor(Math.random() * 3 + 1) * 100);
                this.bets[i] = bet;
            }
        });

        this.socket.emit('update_ui', {
            money: this.money,
            bets: this.bets,
            lastHands: this.lastHands,
            currentPlayer: -1,
            dealerIndex: this.dealerIndex
        });
    }

    startRound() {
        if (!this.isHost) return;

        // Game Over Check? (If only 1 player has money > 0)
        const activePlayers = this.money.filter(m => m > 0).length;
        if (activePlayers < 2) {
            const winnerIndex = this.money.findIndex(m => m > 0);
            const winner = this.players[winnerIndex];
            const winMsg = `GAME SET! Winner: ${winner ? winner.name : 'Unknown'}`;
            this.socket.emit('show_message', { text: winMsg, duration: 5000 });
            this.showMessage(winMsg, 5000);

            setTimeout(() => {
                this.socket.emit('game_reset');
            }, 5000);
            return;
        }

        // Ensure Dealer is active (if dealer eliminated, rotate)
        if (this.money[this.dealerIndex] <= 0) {
            this.rotateDealer();
        }

        this.bets = [0, 0, 0];
        this.lastHands = ["-", "-", "-"];
        this.rollCount = 0;
        this.roundResults = [];

        // Broadcast Reset
        this.socket.emit('update_ui', {
            money: this.money,
            bets: this.bets,
            lastHands: this.lastHands,
            currentPlayer: 0, // irrelevant during betting
            dealerIndex: this.dealerIndex
        });

        // Start Betting Phase
        setTimeout(() => {
            this.socket.emit('start_betting');
            this.checkAutoBetCompletion();
        }, 500);
    }

    checkAutoBetCompletion() {
        // Check if there are any human players who need to bet (and have money)
        const humanBetters = this.players.filter((p, i) => i !== this.dealerIndex && !p.isCpu && this.money[i] > 0);

        if (humanBetters.length === 0) {
            // No humans need to bet
            // Auto-progress
            setTimeout(() => {
                this.handleCpuBets();
                setTimeout(() => {
                    this.setupTurnOrder();
                }, 1000);
            }, 1000);
        }
    }

    startBettingPhase() {
        // Called by socket event
        const myPlayer = this.players.find(p => p.id === this.socket.id);
        const myIndex = this.players.indexOf(myPlayer);

        if (this.money[myIndex] <= 0) {
            this.showMessage("観戦中...", 0);
            return;
        }

        if (myIndex !== this.dealerIndex) {
            this.ui.message.innerText = "賭け金を決めてください";
            this.ui.message.style.display = 'block';

            // Child: Show Bet Modal
            this.ui.betModal.style.display = 'block';
            const input = document.getElementById('bet-input');
            if (input) {
                input.max = this.money[myIndex];
                input.value = Math.min(100, this.money[myIndex]);
            }

            // Setup Confirm Button
            const confirmBtn = document.getElementById('bet-confirm-btn');
            confirmBtn.onclick = () => {
                const val = parseInt(input.value);
                if (val > 0 && val <= this.money[myIndex]) {
                    // Optimistic Update
                    this.bets[myIndex] = val;
                    this.updateScoreUI();

                    this.socket.emit('place_bet', val); // Send to server
                    this.ui.betModal.style.display = 'none';
                    this.showMessage("待機中...", 0);
                } else {
                    alert("不正な金額です");
                }
            };
        } else {
            // Dealer: Wait
            this.showMessage("子のベット待ち...", 0);
        }
    }

    handleGameReset() {
        // Cleanup and show lobby

        // Stop Loop
        cancelAnimationFrame(this.animationId); // Need to store this in animate()

        // Hide Game UI
        document.getElementById('hud').style.display = 'none';
        document.getElementById('chat-container').style.display = 'none';
        document.getElementById('controls').style.display = 'none';
        document.getElementById('rate-table').style.display = 'none';
        document.getElementById('message-area').style.display = 'none';
        document.getElementById('message-area').innerText = '';

        // Show Start Screen (Lobby Waiting)
        document.getElementById('start-screen').style.display = 'flex';

        // Remove Three.js canvas
        if (this.renderer && this.renderer.domElement) {
            // Check if it's still in body
            if (document.body.contains(this.renderer.domElement)) {
                document.body.removeChild(this.renderer.domElement);
            }
        }

        // Clean listeners?
        // The game instance will be overwritten on next start, but listeners on socket might persist?
        // Yes, socket.on in constructor will duplicate if we create new ChinchiroGame.
        // We should define a cleanup method.
        this.cleanup();

        // Signal index.html we are done?
        // index.html handles the 'reset_to_lobby' event too? 
        // No, game.js handles it. 
        // We need to nullify the global game variable in index.html to be safe, 
        // but it's in module scope.
        // Actually, index.html creates `game = new ChinchiroGame`.
        // If we do `game = new ...` again, the old one is garbage collected, 
        // BUT socket listeners remain unless removed.
    }

    cleanup() {
        this.socket.off('game_start');
        this.socket.off('dice_update');
        this.socket.off('update_ui');
        this.socket.off('show_message');
        this.socket.off('show_controls');
        this.socket.off('client_roll_request');
        this.socket.off('start_betting_phase');
        this.socket.off('player_bet');
        this.socket.off('chat_message');
        this.socket.off('reset_to_lobby');

        // Also remove DOM listeners if any
        if (this.ui.rollBtn) this.ui.rollBtn.onclick = null;
    }

    proposeTurn(isRetry = false) {
        // Notify everyone whose turn it is
        this.currentPlayer = this.turnIndex;
        // Skip if current player eliminated (should be handled by setupTurnOrder/nextLogic but double check)
        let count = 0;
        while (this.money[this.currentPlayer] <= 0 && count < this.players.length) {
            this.currentPlayer = (this.currentPlayer + 1) % this.players.length;
            this.turnIndex = this.currentPlayer;
            count++;
            // If we looped back to the first player of the round and they are eliminated,
            // it means all players who were supposed to roll are eliminated.
            if (this.turnIndex === this.firstPlayerIndex) break;
        }

        // If after skipping, the current player is still eliminated, it means everyone is eliminated or only dealer left.
        if (this.money[this.currentPlayer] <= 0) {
            this.endRound(); // Force end round if no one can roll
            return;
        }

        const player = this.players[this.currentPlayer];

        this.socket.emit('update_ui', {
            money: this.money,
            bets: this.bets,
            lastHands: this.lastHands,
            currentPlayer: this.currentPlayer,
            dealerIndex: this.dealerIndex
        });

        if (player.isCpu) {
            // CPU Turn
            if (!isRetry) {
                const msg = `${player.name} の番です (CPU)`;
                this.socket.emit('show_message', { text: msg, duration: 1500 });
                this.showMessage(msg, 1500);
            }

            if (this.isHost) {
                setTimeout(() => {
                    this.rollDice();
                }, 2000);
            }
        } else {
            // Human Turn
            if (!isRetry) {
                const msg = `${player.name} の番です`;
                this.socket.emit('show_message', { text: msg, duration: 1500 });
                this.showMessage(msg, 1500);
            }

            if (player.id === this.socket.id) {
                // My Turn
                setTimeout(() => {
                    this.ui.controls.style.display = 'flex';
                    this.ui.rollBtn.disabled = false;
                }, 1500);
            } else {
                // Someone else's turn
                setTimeout(() => {
                    this.socket.emit('trigger_turn', { playerId: player.id });
                }, 1500);
            }
        }
    }

    /* ... Init Methods ... */
    initThree() {
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x222);

        this.camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 100);
        this.camera.position.set(0, 15, 10);
        this.camera.lookAt(0, 0, 0);

        this.renderer = new THREE.WebGLRenderer({ antialias: true });
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.shadowMap.enabled = true;
        document.body.appendChild(this.renderer.domElement);

        const ambient = new THREE.AmbientLight(0xffffff, 0.5);
        this.scene.add(ambient);
        const dirLight = new THREE.DirectionalLight(0xffffff, 1);
        dirLight.position.set(5, 15, 5);
        dirLight.castShadow = true;
        this.scene.add(dirLight);

        const floorGeo = new THREE.PlaneGeometry(50, 50);
        const floorMat = new THREE.MeshStandardMaterial({ color: 0x333, roughness: 0.8 });
        const floor = new THREE.Mesh(floorGeo, floorMat);
        floor.rotation.x = -Math.PI / 2;
        floor.position.y = -1;
        floor.receiveShadow = true;
        this.scene.add(floor);

        const points = [];
        for (let i = 0; i < 10; i++) {
            points.push(new THREE.Vector2(Math.sin(i * 0.2) * 5 + 2, (i - 5) * 0.5));
        }
        const visualBowlGeo = new THREE.CylinderGeometry(6, 4, 3, 32, 1, true);
        const visualBowlMat = new THREE.MeshStandardMaterial({ color: 0x8d6e63, side: THREE.DoubleSide });
        this.bowlMesh = new THREE.Mesh(visualBowlGeo, visualBowlMat);
        this.bowlMesh.position.y = 0.5;
        this.bowlMesh.receiveShadow = true;
        this.scene.add(this.bowlMesh);

        const bowlFloorGeo = new THREE.CircleGeometry(4, 32);
        const bowlFloorMat = new THREE.MeshStandardMaterial({ color: 0xf5f5dc });
        const bowlFloor = new THREE.Mesh(bowlFloorGeo, bowlFloorMat);
        bowlFloor.rotation.x = -Math.PI / 2;
        bowlFloor.position.y = -0.9;
        bowlFloor.receiveShadow = true;
        this.scene.add(bowlFloor);

        for (let i = 0; i < 3; i++) {
            const die = this.createDieVisual();
            die.position.set(i * 1.5 - 1.5, 5, 0);
            this.scene.add(die);
            this.dice.push(die);
        }
    }

    createDieVisual() {
        const size = 256;
        const dotPositions = {
            1: [[0.5, 0.5]],
            2: [[0.2, 0.2], [0.8, 0.8]],
            3: [[0.2, 0.2], [0.5, 0.5], [0.8, 0.8]],
            4: [[0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]],
            5: [[0.2, 0.2], [0.8, 0.2], [0.5, 0.5], [0.2, 0.8], [0.8, 0.8]],
            6: [[0.2, 0.2], [0.8, 0.2], [0.2, 0.5], [0.8, 0.5], [0.2, 0.8], [0.8, 0.8]]
        };
        const materials = [];
        const faceOrder = [1, 6, 2, 5, 3, 4];
        const colors = { 1: '#d32f2f', default: '#000000' };

        for (let i = 0; i < 6; i++) {
            const faceCanvas = document.createElement('canvas');
            faceCanvas.width = 128;
            faceCanvas.height = 128;
            const fctx = faceCanvas.getContext('2d');
            fctx.fillStyle = '#fff0e6';
            fctx.fillRect(0, 0, 128, 128);
            fctx.strokeStyle = '#ddd';
            fctx.lineWidth = 4;
            fctx.strokeRect(0, 0, 128, 128);

            const num = faceOrder[i];
            fctx.fillStyle = num === 1 ? colors[1] : colors.default;

            dotPositions[num].forEach(pos => {
                fctx.beginPath();
                fctx.arc(pos[0] * 128, pos[1] * 128, num === 1 ? 25 : 12, 0, Math.PI * 2);
                fctx.fill();
            });

            const tex = new THREE.CanvasTexture(faceCanvas);
            materials.push(new THREE.MeshStandardMaterial({ map: tex }));
        }

        const geometry = new THREE.BoxGeometry(1, 1, 1);
        const mesh = new THREE.Mesh(geometry, materials);
        mesh.castShadow = true;
        return mesh;
    }

    initCannon() {
        this.world = new CANNON.World();
        this.world.gravity.set(0, -50, 0);

        const diceMat = new CANNON.Material();
        const floorMat = new CANNON.Material();
        const contactMat = new CANNON.ContactMaterial(floorMat, diceMat, {
            friction: 0.3,
            restitution: 0.4
        });
        this.world.addContactMaterial(contactMat);

        const planeBody = new CANNON.Body({ mass: 0, material: floorMat });
        planeBody.addShape(new CANNON.Plane());
        planeBody.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
        planeBody.position.set(0, -1, 0);
        this.world.addBody(planeBody);

        const segments = 24;
        const radius = 5.0;
        for (let i = 0; i < segments; i++) {
            const angle = (i / segments) * Math.PI * 2;
            const x = Math.cos(angle) * radius;
            const z = Math.sin(angle) * radius;

            const wallBody = new CANNON.Body({ mass: 0, material: floorMat });
            const shape = new CANNON.Box(new CANNON.Vec3(1.5, 4, 1.0));
            wallBody.addShape(shape);
            wallBody.position.set(x, 2, z);
            wallBody.quaternion.setFromAxisAngle(new CANNON.Vec3(0, 1, 0), -angle + Math.PI / 2);
            this.world.addBody(wallBody);
        }

        const size = 0.5;
        const shape = new CANNON.Box(new CANNON.Vec3(size, size, size));
        for (let i = 0; i < 3; i++) {
            const body = new CANNON.Body({ mass: 1, material: diceMat });
            body.addShape(shape);
            body.position.set(0, 10 + i, 0);
            body.angularDamping = 0.5;
            body.linearDamping = 0.5;

            body.addEventListener("collide", (e) => {
                const relativeVelocity = e.contact.getImpactVelocityAlongNormal();
                if (Math.abs(relativeVelocity) > 1) {
                    this.audio.playCollision(Math.abs(relativeVelocity));
                }
            });

            this.world.addBody(body);
            this.diceBodies.push(body);
        }
    }

    rollDice() {
        // this.showMessage("Dice Rolling!", 1000); // Removed debug
        this.isRolling = true;
        this.rollStartTime = Date.now();
        this.socket.emit('roll_start'); // Notify others

        this.diceBodies.forEach((b, i) => {
            b.wakeUp();
            b.position.set((Math.random() - 0.5) * 1, 6 + i * 1.5, (Math.random() - 0.5) * 1);
            b.velocity.set(0, 0, 0);
            b.angularVelocity.set(0, 0, 0);
            b.quaternion.set(Math.random(), Math.random(), Math.random(), Math.random());
            b.quaternion.normalize();
            b.applyImpulse(new CANNON.Vec3((Math.random() - 0.5) * 10, -30, (Math.random() - 0.5) * 10), b.position);
            b.angularVelocity.set(Math.random() * 20, Math.random() * 20, Math.random() * 20);
        });

        // Wait for stop (Host only)
        this.waitForDiceStop();
    }

    waitForDiceStop() {
        const check = setInterval(() => {
            // Check total velocity
            let totalVel = 0;
            this.diceBodies.forEach(b => totalVel += b.velocity.length() + b.angularVelocity.length());

            if (this.isRolling && (Date.now() - this.rollStartTime > 1000) && totalVel < 0.5) {
                clearInterval(check);
                this.isRolling = false;
                this.resolveRoll();
            }
        }, 100);
    }

    resolveRoll() {
        // Host determines result
        const faces = this.getFaceValues();
        const analysis = this.analyzeHand(faces);

        // Store result for round end calculation
        this.roundResults[this.currentPlayer] = analysis;
        this.rollCount++;

        const resultName = analysis.type === 'MENASHI' ? `目なし (${this.rollCount}/3)` : analysis.name;
        this.lastHands[this.currentPlayer] = resultName;

        // Broadcast to others
        this.socket.emit('update_ui', {
            money: this.money,
            bets: this.bets,
            lastHands: this.lastHands,
            currentPlayer: this.currentPlayer,
            dealerIndex: this.dealerIndex
        });

        // Update Host UI locally
        this.updateScoreUI();

        // Standardized Message
        const msgText = `${this.players[this.currentPlayer].name}: ${analysis.name || '目なし'}`;
        this.socket.emit('show_message', { text: msgText, duration: 2000 });
        this.showMessage(msgText, 2000);

        // Proceed to next logic
        setTimeout(() => {
            if (analysis.type === 'MENASHI' && this.rollCount < 3) {
                // Retry same player
                const retryText = `${this.players[this.currentPlayer].name}: 再挑戦 (${this.rollCount}/3)`;
                this.socket.emit('show_message', { text: retryText, duration: 1000 });
                this.showMessage(retryText, 1000);

                setTimeout(() => {
                    this.proposeTurn(true);
                }, 1000);
            } else {
                // Next turn
                this.rollCount = 0; // Reset for next player

                // Find next player
                let nextIdx = (this.turnIndex + 1) % this.players.length;
                let count = 0;
                while (this.money[nextIdx] <= 0 && count < this.players.length) {
                    nextIdx = (nextIdx + 1) % this.players.length;
                    count++;
                }
                this.turnIndex = nextIdx;

                // If we are back at the start player, round ends.
                if (this.turnIndex === this.firstPlayerIndex) {
                    this.endRound();
                } else {
                    this.proposeTurn();
                }
            }
        }, 2000);
    }

    rotateDealer() {
        let nextDealer = (this.dealerIndex + 1) % this.players.length;
        let count = 0;
        while (this.money[nextDealer] <= 0 && count < this.players.length) {
            nextDealer = (nextDealer + 1) % this.players.length;
            count++;
        }
        // If all players are eliminated, nextDealer might loop back to original dealerIndex
        // This case should be caught by game over check in startRound.
        this.dealerIndex = nextDealer;
    }

    endRound() {
        // Calculate Payouts
        const dealer = this.roundResults[this.dealerIndex];
        const dealerStr = dealer ? dealer.strength : -100;
        const dealerIsHifumi = dealer && dealer.type === 'HIFUMI';
        const dealerIsPinzoro = dealer && dealer.type === 'PINZORO';

        let summary = [];

        this.players.forEach((p, i) => {
            if (i === this.dealerIndex) return; // Skip dealer self-check
            if (this.money[i] <= 0) return; // Skip eliminated players

            const playerRes = this.roundResults[i];
            const playerStr = playerRes ? playerRes.strength : -100;
            const bet = this.bets[i];

            if (bet === 0) return; // No bet?

            let amount = 0;
            let win = false;

            // Logic: Dealer Wins Ties
            if (dealerIsHifumi) {
                // Hifumi: Dealer loses x2 (unless player is also special? rule says dealer hifumi is weak)
                // Usually Hifumi means Dealer pays x2 to everyone
                amount = bet * 2;
                win = true;
            } else if (playerRes.type === 'HIFUMI') {
                // Player Hifumi: Player loses x2
                amount = -bet * 2;
                win = false;
            } else if (dealerStr >= playerStr) {
                // Dealer Wins (or Tie)
                // Player loses Bet * Dealer Mult
                const mult = dealer ? dealer.mult : 1;
                amount = -bet * mult;
                win = false;
            } else {
                // Player Wins
                // Player gets Bet * Player Mult
                const mult = playerRes ? playerRes.mult : 1;
                amount = bet * mult;
                win = true;
            }

            this.money[i] += amount;
            this.money[this.dealerIndex] -= amount;

            summary.push(`${p.name}: ${amount > 0 ? '+' : ''}${amount}G`);
        });

        // Broadcast Final State
        this.socket.emit('update_ui', {
            money: this.money,
            bets: this.bets,
            lastHands: this.lastHands,
            currentPlayer: -1,
            dealerIndex: this.dealerIndex
        });
        this.updateScoreUI();

        // Show Summary
        const summaryText = summary.join('\n');
        this.socket.emit('show_message', { text: "ラウンド終了\n" + summaryText, duration: 4000 });
        this.showMessage("ラウンド終了\n" + summaryText, 4000);

        setTimeout(() => {
            this.rotateDealer();
            this.startRound();
        }, 5000);
    }

    getFaceValues() {
        const normals = [
            new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0),
            new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0),
            new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1)
        ];
        const values = [1, 6, 2, 5, 3, 4];
        const results = [];
        const worldUp = new THREE.Vector3(0, 1, 0);

        this.dice.forEach(mesh => {
            let bestDot = -1.0;
            let bestVal = 1;
            const rotation = new THREE.Matrix4().makeRotationFromQuaternion(mesh.quaternion);
            normals.forEach((n, i) => {
                const worldN = n.clone().applyMatrix4(rotation).normalize();
                const dot = worldN.dot(worldUp);
                if (dot > bestDot) { bestDot = dot; bestVal = values[i]; }
            });
            results.push(bestVal);
        });
        return results.sort((a, b) => a - b);
    }

    analyzeHand(dice) {
        const d1 = dice[0], d2 = dice[1], d3 = dice[2];
        if (d1 === 1 && d2 === 1 && d3 === 1) return { ...HAND_TYPES.PINZORO };
        if (d1 === d2 && d2 === d3) return { ...HAND_TYPES.ARASHI, name: `アラシ (${d1})` };
        if (d1 === 4 && d2 === 5 && d3 === 6) return { ...HAND_TYPES.SHIGORO };
        if (d1 === 1 && d2 === 2 && d3 === 3) return { ...HAND_TYPES.HIFUMI };
        if (d1 === d2) return { ...HAND_TYPES.POINT, strength: d3, name: `${d3}` };
        if (d2 === d3) return { ...HAND_TYPES.POINT, strength: d1, name: `${d1}` };
        if (d1 === d3) return { ...HAND_TYPES.POINT, strength: d2, name: `${d2}` };
        return { ...HAND_TYPES.MENASHI };
    }

    animate() {
        this.animationId = requestAnimationFrame(() => this.animate());

        if (this.isHost) {
            const dt = 1 / 60;
            if (this.world) this.world.step(dt);

            const updateData = [];
            for (let i = 0; i < 3; i++) {
                this.dice[i].position.copy(this.diceBodies[i].position);
                this.dice[i].quaternion.copy(this.diceBodies[i].quaternion);
                updateData.push({
                    p: { x: this.diceBodies[i].position.x, y: this.diceBodies[i].position.y, z: this.diceBodies[i].position.z },
                    q: { x: this.diceBodies[i].quaternion.x, y: this.diceBodies[i].quaternion.y, z: this.diceBodies[i].quaternion.z, w: this.diceBodies[i].quaternion.w },
                    v: this.diceBodies[i].velocity.length()
                });
            }
            this.socket.emit('dice_update', updateData);
        }

        this.renderer.render(this.scene, this.camera);
    }

    updateScoreUI() {
        const p = this.money; // array of money
        const b = this.bets;
        const h = this.lastHands;

        const scoreIds = ['p-score', 'c1-score', 'c2-score', 'c3-score'];

        scoreIds.forEach((id, i) => {
            const el = document.getElementById(id);
            if (i < this.players.length) {
                const player = this.players[i];
                const isMe = (player.id === this.socket.id);
                const isDealer = (this.dealerIndex === i);

                let displayName = player.name;
                if (player.isCpu) displayName += " (CPU)";
                if (isMe) displayName += " (あなた)";

                const betDisplay = isDealer ? "親" : (b[i] > 0 ? `${b[i]} G` : "-");

                let html = `<span>${displayName}${isDealer ? " [親]" : ""}</span>`;
                html += `<span>${p[i]} G</span>`;
                html += `<span>${betDisplay}</span>`;
                html += `<span>${h[i]}</span>`;

                el.innerHTML = html;
                el.style.display = 'grid';

                // Highlight current turn player
                if (this.currentPlayer === i) {
                    // Add highlight class
                    el.style.border = "2px solid #ffca28";
                } else {
                    el.style.border = "none";
                }
            } else {
                el.style.display = 'none';
            }
        });

        const dealerName = this.players[this.dealerIndex] ? this.players[this.dealerIndex].name : "-";
        this.ui.dealerName.innerText = dealerName;
    }

    showMessage(text, duration) {
        this.ui.message.innerText = text;
        this.ui.message.style.display = 'block';
        setTimeout(() => this.ui.message.style.display = 'none', duration);
    }
}
