import { EventEmitter } from 'node:events';

class Telemetry extends EventEmitter {
    constructor() {
        super();
        this.setMaxListeners(100);
        this.history = [];
        this.seq = 0;
    }

    publish(type, data = {}) {
        const event = { seq: ++this.seq, ts: new Date().toISOString(), type, ...data };
        this.history.push(event);
        if (this.history.length > 2000) this.history.shift();
        this.emit('event', event);
        return event;
    }

    reset() {
        this.history = [];
        this.publish('reset');
    }
}

export const bus = new Telemetry();
