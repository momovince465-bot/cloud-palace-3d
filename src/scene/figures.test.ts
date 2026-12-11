import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWalkGraph, sampleEdgePosition, type WalkNode, type WalkEdge } from './figures';

test('buildWalkGraph links bidirectional edges and preserves arch heights', () => {
  const nodes: WalkNode[] = [
    { id: 'a', x: 0, y: 1.6, z: 5.4 },
    { id: 'b', x: 4.8, y: 1.6, z: 5.4 },
    { id: 'c', x: 7.4, y: 1.6, z: 5.4, scenicPause: true },
  ];
  const edges: WalkEdge[] = [
    { from: 'a', to: 'b', archHeight: 0.65 },
    { from: 'b', to: 'c' },
  ];

  const graph = buildWalkGraph(nodes, edges);
  assert.equal(graph.nodes.size, 3);
  assert.deepEqual(graph.neighbors.get('a'), [{ to: 'b', archHeight: 0.65 }]);
  assert.deepEqual(graph.neighbors.get('b'), [
    { to: 'a', archHeight: 0.65 },
    { to: 'c', archHeight: 0 },
  ]);
  assert.deepEqual(graph.neighbors.get('c'), [{ to: 'b', archHeight: 0 }]);
});

test('sampleEdgePosition interpolates linear stairs and sinusoidal bridge arches cleanly', () => {
  const a: WalkNode = { id: 'west', x: 0.2, y: 1.6, z: 5.4 };
  const b: WalkNode = { id: 'east', x: 4.8, y: 1.6, z: 5.4 };

  const start = sampleEdgePosition(a, b, 0, 0.7);
  const mid = sampleEdgePosition(a, b, 0.5, 0.7);
  const end = sampleEdgePosition(a, b, 1, 0.7);

  assert.ok(Math.abs(start.x - 0.2) < 1e-6 && Math.abs(start.y - 1.6) < 1e-6);
  assert.ok(Math.abs(mid.x - 2.5) < 1e-6 && Math.abs(mid.y - 2.3) < 1e-6);
  assert.ok(Math.abs(end.x - 4.8) < 1e-6 && Math.abs(end.y - 1.6) < 1e-6);

  // Stair slope without arch
  const stairBot: WalkNode = { id: 'bot', x: 0, y: 1.6, z: 4.0 };
  const stairTop: WalkNode = { id: 'top', x: 0, y: 3.7, z: 1.5 };
  const stairMid = sampleEdgePosition(stairBot, stairTop, 0.5, 0);
  assert.ok(Math.abs(stairMid.y - 2.65) < 1e-6);
});
