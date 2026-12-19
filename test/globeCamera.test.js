import { expect, test } from 'vitest';
import { Camera, latScale } from '../lib/globe/camera.js';

function camera(lat, zoom) {
  const cam = new Camera();
  Object.assign(cam, { width: 390, height: 844, minZoom: 0.4, maxZoom: 6 });
  cam.setCenter(0, lat);
  cam.setZoom(zoom);
  return cam;
}

test('panning a zoomed-out globe to a pole keeps its size', () => {
  const cam = camera(18, 1);
  const radius = cam.radius();
  for (const lat of [60, 80, 85]) {
    cam.setCenter(0, lat);
    cam.clampNorm();
    expect(cam.radius()).toBeCloseTo(radius, 6);
  }
});

test('the smallest planet is the same size at the equator and at a pole', () => {
  const equator = camera(0, -5);
  const pole = camera(85, -5);
  expect(equator.zoom).toBeCloseTo(0.4, 6);
  expect(pole.radius()).toBeCloseTo(equator.radius(), 6);
  expect(pole.zoom).toBeCloseTo(0.4 + latScale(85), 6);
});

test('styles never see a zoom below the minimum near a pole', () => {
  const cam = camera(18, 1);
  cam.setCenter(0, 85);
  cam.clampNorm();
  expect(cam.zoom).toBeLessThan(0);
  expect(cam.styleZoom).toBeCloseTo(0.4, 6);
});

test('the maximum still limits the reported zoom', () => {
  const cam = camera(60, 20);
  expect(cam.zoom).toBeCloseTo(6, 6);
});
