// Procedural Staunton-style chess pieces built from lathe profiles, so no model files are needed.
import * as THREE from 'three';
import { mergeGeometries } from './vendor/BufferGeometryUtils.js';

const SEGMENTS = 40;

// Profiles are [radius, height] pairs from the bottom of the piece upwards.
const BASE = [[0, 0], [0.36, 0], [0.37, 0.04], [0.34, 0.08], [0.3, 0.1], [0.3, 0.13], [0.25, 0.16]];

const PROFILES = {
  p: [...BASE, [0.15, 0.22], [0.11, 0.42], [0.17, 0.45], [0.17, 0.48], [0.1, 0.5], [0.15, 0.55], [0.17, 0.62], [0.15, 0.69], [0.09, 0.74], [0, 0.75]],
  r: [...BASE, [0.22, 0.22], [0.19, 0.62], [0.25, 0.66], [0.27, 0.72], [0.27, 0.86], [0.2, 0.86], [0.2, 0.8], [0, 0.8]],
  b: [...BASE, [0.17, 0.24], [0.11, 0.62], [0.2, 0.66], [0.2, 0.69], [0.12, 0.72], [0.16, 0.8], [0.17, 0.9], [0.13, 1.0], [0.06, 1.06], [0.08, 1.1], [0.05, 1.14], [0, 1.15]],
  q: [...BASE, [0.19, 0.26], [0.12, 0.8], [0.22, 0.84], [0.22, 0.88], [0.15, 0.91], [0.19, 1.04], [0.24, 1.14], [0.18, 1.16], [0.1, 1.17], [0, 1.18]],
  k: [...BASE, [0.2, 0.26], [0.13, 0.84], [0.23, 0.88], [0.23, 0.92], [0.16, 0.95], [0.2, 1.1], [0.22, 1.18], [0.12, 1.22], [0, 1.23]],
  n: [...BASE, [0.22, 0.22], [0.2, 0.3], [0.26, 0.34], [0.26, 0.38], [0, 0.38]],
};

function lathe(profile) {
  const points = profile.map(([r, y]) => new THREE.Vector2(r, y));
  return new THREE.LatheGeometry(points, SEGMENTS);
}

// The knight's head is an extruded side silhouette standing on a short lathe base.
function knightHead() {
  const s = new THREE.Shape();
  s.moveTo(-0.2, 0);
  s.lineTo(0.22, 0);
  s.bezierCurveTo(0.2, 0.18, 0.1, 0.3, 0.14, 0.44);
  s.lineTo(0.3, 0.52);
  s.bezierCurveTo(0.34, 0.6, 0.3, 0.66, 0.24, 0.66);
  s.lineTo(0.06, 0.74);
  s.lineTo(0.02, 0.84);
  s.lineTo(-0.06, 0.74);
  s.bezierCurveTo(-0.2, 0.68, -0.26, 0.5, -0.24, 0.32);
  s.bezierCurveTo(-0.24, 0.18, -0.22, 0.08, -0.2, 0);
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.2, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 4, curveSegments: 16 });
  geo.translate(0, 0.34, -0.1);
  return geo;
}

function kingCross() {
  const v = new THREE.BoxGeometry(0.06, 0.22, 0.06);
  v.translate(0, 1.32, 0);
  const h = new THREE.BoxGeometry(0.18, 0.06, 0.06);
  h.translate(0, 1.34, 0);
  return [v, h];
}

function queenCrown() {
  const parts = [];
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2;
    const ball = new THREE.SphereGeometry(0.035, 12, 8);
    ball.translate(Math.cos(a) * 0.2, 1.17, Math.sin(a) * 0.2);
    parts.push(ball);
  }
  const top = new THREE.SphereGeometry(0.06, 16, 12);
  top.translate(0, 1.22, 0);
  parts.push(top);
  return parts;
}

const cache = new Map();

// One shared, merged geometry per piece type keeps draw calls low.
export function pieceGeometry(type) {
  if (cache.has(type)) return cache.get(type);
  const parts = [lathe(PROFILES[type])];
  if (type === 'n') parts.push(knightHead());
  if (type === 'k') parts.push(...kingCross());
  if (type === 'q') parts.push(...queenCrown());
  // Lathe and extrude geometries carry different attributes; keep only position + normal.
  const cleaned = parts.map((g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    for (const name of Object.keys(ng.attributes)) if (name !== 'position' && name !== 'normal') ng.deleteAttribute(name);
    return ng;
  });
  const merged = mergeGeometries(cleaned, false);
  merged.computeBoundingBox();
  cache.set(type, merged);
  return merged;
}
