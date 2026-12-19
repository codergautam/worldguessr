// A DOM element pinned to a place on the globe. It sits in the map's canvas
// container (above the canvas), moves with every camera change, and takes the
// `opacityWhenCovered` opacity while its place is behind the planet, fading
// over 0.2 s. The root's inline opacity belongs to the marker, so callers fade
// its children instead.

import { LngLat } from './geo.js';

const ANCHOR = {
  center: 'translate(-50%,-50%)',
  top: 'translate(-50%,0)',
  'top-left': 'translate(0,0)',
  'top-right': 'translate(-100%,0)',
  bottom: 'translate(-50%,-100%)',
  'bottom-left': 'translate(0,-100%)',
  'bottom-right': 'translate(-100%,-100%)',
  left: 'translate(0,-50%)',
  right: 'translate(-100%,-50%)',
};

export class Marker {
  constructor(options = {}) {
    this._anchor = options.anchor || 'center';
    const off = options.offset || [0, 0];
    this._offset = Array.isArray(off) ? off : [off.x || 0, off.y || 0];
    this._opacity = options.opacity ?? '1';
    this._covered = options.opacityWhenCovered ?? '0.2';
    this._element = options.element || defaultElement();
    this._lngLat = null;
    this._map = null;
    const s = this._element.style;
    s.position = 'absolute';
    s.top = '0';
    s.left = '0';
    s.willChange = 'transform';
    s.transition = 'opacity 0.2s';
    this._element.classList.add('wg-globe-marker');
  }

  getElement() {
    return this._element;
  }

  setLngLat(lngLat) {
    this._lngLat = LngLat.convert(lngLat);
    this._update();
    return this;
  }

  addTo(map) {
    this.remove();
    this._map = map;
    map._markers.add(this);
    map.getCanvasContainer().appendChild(this._element);
    this._update();
    return this;
  }

  remove() {
    if (this._map) {
      this._map._markers.delete(this);
      this._map = null;
    }
    this._element.remove();
    return this;
  }

  // Rounded to whole pixels except while the camera moves.
  _update(moving = false) {
    const map = this._map;
    if (!map || !this._lngLat) return;
    const p = map._camera.project(this._lngLat.lng, this._lngLat.lat);
    let x = p.x + this._offset[0], y = p.y + this._offset[1];
    if (!moving) { x = Math.round(x); y = Math.round(y); }
    this._element.style.transform = `${ANCHOR[this._anchor] || ANCHOR.center} translate(${x}px,${y}px) rotateX(0deg) rotateZ(0deg)`;
    const covered = map._camera.occluded(this._lngLat.lng, this._lngLat.lat);
    const opacity = covered ? this._covered : this._opacity;
    if (this._element.style.opacity !== opacity) this._element.style.opacity = opacity;
    this._element.classList.toggle('wg-globe-marker--covered', covered);
  }
}

function defaultElement() {
  const el = document.createElement('div');
  el.style.width = el.style.height = '14px';
  el.style.borderRadius = '50%';
  el.style.background = '#3fb1ce';
  el.style.border = '2px solid #fff';
  return el;
}
