// Minimal event emitter: on, once (a promise without a listener), off, fire.

export class Evented {
  on(type, fn) {
    if (!this._listeners) this._listeners = new Map();
    let list = this._listeners.get(type);
    if (!list) this._listeners.set(type, (list = []));
    list.push(fn);
    return this;
  }

  once(type, fn) {
    if (!fn) return new Promise((resolve) => this.once(type, resolve));
    const wrapped = (e) => {
      this.off(type, wrapped);
      fn.call(this, e);
    };
    wrapped._original = fn;
    return this.on(type, wrapped);
  }

  off(type, fn) {
    const list = this._listeners && this._listeners.get(type);
    if (!list) return this;
    const i = list.findIndex((l) => l === fn || l._original === fn);
    if (i >= 0) list.splice(i, 1);
    return this;
  }

  fire(type, data = {}) {
    const list = this._listeners && this._listeners.get(type);
    if (!list || !list.length) return this;
    const event = Object.assign({ type, target: this }, data);
    for (const fn of list.slice()) {
      try {
        fn.call(this, event);
      } catch (err) {
        setTimeout(() => { throw err; });
      }
    }
    return this;
  }
}
