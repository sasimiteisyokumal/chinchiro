export class SoundManager {
    constructor() {
        this.ctx = new (window.AudioContext || window.webkitAudioContext)();
        this.enabled = false;
    }

    resume() {
        if (this.ctx.state === 'suspended') {
            this.ctx.resume();
        }
        this.enabled = true;
    }

    playCollision(velocity) {
        if (!this.enabled) return;

        if (velocity < 0.5) return;

        const t = this.ctx.currentTime;
        // Limit volume logic
        const volume = Math.min(1.0, velocity / 15);

        // Metallic "Clank" Synthesis
        // Use multiple triangle/square oscillators with non-integer ratios (inharmonic)
        const fundamental = 1200 + Math.random() * 200;
        const ratios = [1, 1.5, 1.98, 2.44]; // Metal-like ratios

        ratios.forEach((ratio, i) => {
            const osc = this.ctx.createOscillator();
            const gain = this.ctx.createGain();

            osc.type = i % 2 === 0 ? 'triangle' : 'square';
            osc.frequency.value = fundamental * ratio;

            // Short sharp envelope
            gain.gain.setValueAtTime(0, t);
            gain.gain.linearRampToValueAtTime(volume * (0.5 / (i + 1)), t + 0.005);
            gain.gain.exponentialRampToValueAtTime(0.001, t + 0.1 + (Math.random() * 0.05));

            osc.connect(gain);
            gain.connect(this.ctx.destination);

            osc.start(t);
            osc.stop(t + 0.2);
        });
    }
}
