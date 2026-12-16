/* =====================================================================
   LEVELS. Units are metres, y points up, ground top is y = 0.
   solids: [x, y, w, h] (bottom-left corner)   spikes: [x, y, w]
   Each build(N) gets the number of players so puzzles scale.
   ===================================================================== */
function makeLevels() {
  'use strict';
  const levels = [];

  // ---------- 0. Lobby: a playground while everyone joins ----------
  levels.push({
    name: 'Lobby',
    build: () => ({
      bounds: [-1, 35], killY: -8, spawn: [3, 0.1],
      solids: [
        [-3, -4, 41, 4], [-3, 0, 2, 12], [35, 0, 2, 12],
        [5, 1.7, 3, 0.4], [11, 3.1, 3.5, 0.4],
        [20, 0, 4, 2.2], [26.5, 0, 2, 0.8], [28.5, 0, 2, 1.6], [30.5, 0, 4.5, 2.4],
      ],
      polys: [[[14, 0], [20, 0], [20, 2.2]]],
      signs: [
        { x: 7.5, y: 5.5, t: 'Doodle Park', s: 1.1 },
        { x: 7.5, y: 4.6, t: 'Move around while your friends join', s: 0.45 },
        { x: 27, y: 5.6, t: 'The host picks a level and presses Start', s: 0.5 },
        { x: 27, y: 4.8, t: 'Try G next to a friend to glue together (hold G to let go)', s: 0.38 },
      ],
    }),
  });

  // ---------- 1. First steps ----------
  levels.push({
    name: 'First Steps',
    build: () => ({
      bounds: [-1, 47], killY: -7, spawn: [0.4, 0.1],
      solids: [
        [-3, -4, 15, 4], [-3, 0, 2, 12],          // start ground
        [12, -4, 3, 2],                           // pit floor
        [15, -4, 7, 4], [19, 0, 3, 1.0],          // ground + step
        [22, -4, 8, 5.8],                         // raised ground (top 1.8)
        [26, 3.3, 3, 0.4],                        // key ledge (top 3.7)
        [30, -4, 18, 4], [46, 0, 2, 12],          // final stretch
      ],
      spikes: [[12, -2, 3], [35, 0, 2]],
      key: [27.5, 4.5],
      door: [42, 0],
      cps: [[16.5, 0], [31, 0]],
      signs: [
        { x: 4, y: 4.2, t: '← → move   ↑ jump', s: 0.6 },
        { x: 13.5, y: 3.2, t: 'Jump!', s: 0.6 },
        { x: 27.5, y: 6.2, t: 'Grab the key, open the door', s: 0.5 },
        { x: 42, y: 4.2, t: 'Everyone in! (↓ to enter)', s: 0.5 },
      ],
    }),
  });

  // ---------- 2. Tower: stack on each other ----------
  levels.push({
    name: 'Tower',
    build: (N) => {
      const H = N >= 2 ? 3.1 : 2.0;
      return {
        bounds: [-1, 41], killY: -7, spawn: [0.4, 0.1],
        solids: [
          [-3, -4, 45, 4], [-3, 0, 2, 14], [40, 0, 2, 14],
          [14, 1.8, 4.2, H - 1.8],                 // tower top (a tunnel hides under it)
        ],
        gates: [{ x: 14, y: 0, w: 4.2, h: 1.8, plates: [0] }],
        plates: [{ x: 15.3, y: H, w: 1.6, req: 1, latch: true }],
        key: [16.1, H + 1.5],
        door: [33, 0],
        cps: [[20.5, 0]],
        signs: [
          { x: 7.5, y: 4.8, t: N >= 2 ? 'Too high? Stand on each other\u2019s heads!' : 'Jump up and press the button', s: 0.55 },
          { x: 7.5, y: 3.9, t: N >= 2 ? 'Flat shapes stack best' : '', s: 0.42 },
          { x: 16.1, y: H + 3.2, t: 'The button opens the tunnel', s: 0.45 },
        ],
      };
    },
  });

  // ---------- 3. Lift: everyone aboard ----------
  levels.push({
    name: 'All Aboard',
    build: (N) => {
      const w = Math.max(4, 1.15 * N + 1.2);
      const x0 = 15, x1 = x0 + w;
      return {
        bounds: [-1, x1 + 28], killY: -8, spawn: [0.4, 0.1],
        solids: [
          [-3, -4, x0 + 3, 4], [-3, 0, 2, 16],               // start
          [x0, -4, w, 3.5],                                  // under the lift
          [x1, -4, 6, 12],                                   // wall up to the top floor (top 8)
          [x1 + 6, -4, 6, 10.5],                             // spike pit floor (top 6.5)
          [x1 + 9, -4, 22, 12], [x1 + 26, 8, 2, 10],         // top floor + end wall
        ],
        spikes: [[x1 + 6, 6.5, 3]],
        lifts: [{ x: x0, y: -0.5, w, h: 0.5, x2: x0, y2: 7.5, req: N, speed: 2.0 }],
        key: [x1 + 3.2, 9.4],
        door: [x1 + 21, 8],
        cps: [[x1 + 1.5, 8]],
        signs: [
          { x: 7.5, y: 4.2, t: 'The lift only rises with EVERYONE on it', s: 0.5 },
          { x: x0 + w / 2, y: 11.8, t: 'Stack up if it’s crowded', s: 0.45 },
        ],
      };
    },
  });

  // ---------- 4. Heavy: push together ----------
  levels.push({
    name: 'Heavy Lifting',
    build: (N) => ({
      bounds: [-1, 55], killY: -8, spawn: [0.4, 0.1],
      solids: [
        [-3, -4, 21, 4], [-3, 0, 2, 14],
        [18, -4, 8.2, 2.2],                       // pit floor (top -1.8)
        [26.2, -4, 30, 4], [54, 0, 2, 14],
        [30, 1.6, 2.4, 0.35],                     // little shelf with the key
      ],
      spikes: [[18, -1.8, 8.2]],
      blocks: [{ x: 10, y: 0, w: 8, h: 1.8, req: N }],
      key: [31.2, 2.9],
      door: [47, 0],
      cps: [[27.5, 0]],
      signs: [
        { x: 14, y: 3.6, t: N > 1 ? 'Heavy! All ' + N + ' of you must push' : 'Push the crate into the pit', s: 0.5 },
        { x: 22, y: 3.2, t: 'Too far to jump\u2026', s: 0.5 },
      ],
    }),
  });

  // ---------- 5. Hold the door ----------
  levels.push({
    name: 'Hold the Door',
    build: (N) => ({
      bounds: [-1, 47], killY: -8, spawn: [0.4, 0.1],
      solids: [
        [-3, -4, 52, 4], [-3, 0, 2, 8], [46, 0, 2, 8],
        [-3, 4.2, 52, 3],                         // ceiling
      ],
      plates: [
        { x: 6, y: 0, w: 1.8, req: 1 },
        { x: 21, y: 0, w: 1.8, req: Math.max(1, Math.min(2, N - 1)) },
        { x: 32, y: 0, w: 1.8, req: 1 },
      ],
      gates: [
        { x: 14, y: 0, w: 1, h: 4.2, plates: [0, 1, 2] },
        { x: 28, y: 0, w: 1, h: 4.2, plates: [1, 2] },
      ],
      key: [25.5, 1.2],
      door: [40.5, 0],
      cps: [[16.5, 0], [30.5, 0]],
      signs: [
        { x: 4, y: 3, t: 'Hold the button for your friends', s: 0.45 },
        { x: 21.9, y: 3, t: 'Then they hold one for you', s: 0.45 },
      ],
    }),
  });

  // ---------- 6. Special Delivery: glue yourselves into a car ----------
  levels.push({
    name: 'Special Delivery',
    build: (N) => ({
      bounds: [-1, 64], killY: -8, spawn: [0.4, 0.1],
      solids: [
        [-3, -4, 70, 4], [-3, 0, 2, 14], [63, 0, 2, 14],
        [12.2, 3.3, 0.8, 0.5], [16.0, 3.3, 0.8, 0.5],    // shelf ends holding the trapdoor (a loaded car fits under)
        [28, 0, 3, 1.4],                                  // hilltop
      ],
      polys: [[[22, 0], [28, 0], [28, 1.4]], [[31, 1.4], [31, 0], [37, 0]], [[42, 0], [43, 0.32], [44, 0]]],
      gates: [{ x: 13.0, y: 3.3, w: 3.0, h: 0.3, dir: 'right', plates: [0] }],
      plates: [{ x: 13.2, y: 0, w: 2.6, req: 1 }],
      cargo: { x: 14.0, y: 3.6, w: 1.0, h: 0.8 },
      goal: [50, 0, 4.6, 3.2],
      door: [58.5, 0],
      cps: [[38, 0]],
      signs: N > 1 ? [
        { x: 6.2, y: 6.3, t: 'This package is too heavy for one!', s: 0.55 },
        { x: 6.2, y: 5.25, t: 'G next to a friend = glue together, hold G = let go', s: 0.4 },
        { x: 6.2, y: 4.55, t: 'Circles glue on as wheels. Wheels: tap G to brake', s: 0.4 },
        { x: 6.2, y: 3.85, t: 'Tip: a long flat body on two circles makes a car', s: 0.36 },
        { x: 14.5, y: 5.4, t: 'Park under the shelf', s: 0.45 },
        { x: 52.3, y: 4.7, t: 'Deliver it here', s: 0.5 },
      ] : [
        { x: 6.2, y: 5.2, t: 'Stand under the shelf and carry the package here', s: 0.45 },
        { x: 52.3, y: 4.7, t: 'Deliver it here', s: 0.5 },
      ],
    }),
  });

  // ---------- 6. Ramps & rides ----------
  levels.push({
    name: 'Ramps & Rides',
    build: () => ({
      bounds: [-1, 71], killY: -8, spawn: [0.4, 8.1],
      solids: [
        [-3, -4, 11, 12], [-3, 8, 2, 8],          // hilltop (top 8)
        [8, -4, 14, 6], [22, -4, 6, 6],           // under the ramp, flat (top 2)
        [28, -4, 10, 2],                          // pit floor (top -2)
        [38, -4, 8, 6],                           // landing (top 2)
        [46, -4, 12, 6],                          // ground under the stairs
        [46, 2, 3, 1], [49, 2, 3, 2], [52, 2, 3, 3], [55, 2, 3, 4],
        [58, -4, 14, 10], [70, 6, 2, 10],         // top floor (top 6)
      ],
      polys: [[[8, 8], [8, 2], [22, 2]]],
      spikes: [[28, -2, 10]],
      lifts: [{ x: 28.4, y: 1.5, w: 3, h: 0.5, x2: 34.6, y2: 1.5, loop: true, speed: 2.4 }],
      key: [33, 4.3],
      door: [66, 6],
      cps: [[23, 2], [39.5, 2], [59.5, 6]],
      signs: [
        { x: 13, y: 9.6, t: 'Wheee!', s: 0.7 },
        { x: 33, y: 7.2, t: 'Ride the platform, grab the key', s: 0.45 },
      ],
    }),
  });

  // ---------- 7. Finale ----------
  levels.push({
    name: 'Grand Finale',
    build: (N) => {
      const lw = Math.max(4, 1.15 * N + 1.2);
      const lx = 44;
      return {
        bounds: [-1, lx + lw + 20], killY: -8, spawn: [0.4, 0.1],
        solids: [
          [-3, -4, 18, 4], [-3, 0, 2, 16],
          [14, -4, 30, 7.2],                      // upper floor (top 3.2)
          [14, 6.4, 30, 1.6],                     // ceiling over the gate corridor
          [lx, -4, lw, 6.7],                      // under the lift (top 2.7)
          [lx + lw, -4, 22, 14], [lx + lw + 18, 10, 2, 8], // top floor (top 10)
        ],
        blocks: [{ x: 10, y: 0, w: 2.2, h: 1.8, req: N }],
        plates: [
          { x: 20, y: 3.2, w: 1.8, req: Math.max(1, Math.ceil(N / 2)) },
          { x: 36, y: 3.2, w: 1.8, req: 1 },
        ],
        gates: [{ x: 30, y: 3.2, w: 1, h: 3.2, plates: [0, 1] }],
        lifts: [{ x: lx, y: 2.7, w: lw, h: 0.5, x2: lx, y2: 9.5, req: N, speed: 2.0 }],
        key: [lx + lw + 4, 11.4],
        door: [lx + lw + 13, 10],
        cps: [[15.5, 3.2], [32, 3.2], [lx + lw + 1.5, 10]],
        signs: [
          { x: 7, y: 4.4, t: 'Push the crate to the wall', s: 0.5 },
          { x: 24, y: 5.6, t: N > 1 ? Math.ceil(N / 2) + ' on the button opens the gate' : 'Button opens the gate', s: 0.42 },
          { x: lx + lw / 2, y: 13.2, t: 'All aboard, one last time', s: 0.45 },
        ],
      };
    },
  });

  return levels;
}
if (typeof module !== 'undefined') module.exports = makeLevels;
