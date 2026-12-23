// 100-unit artwork shared by the DOM and Canvas. No user text enters the SVG.
const ink = '#11132b';
const paper = '#fffceb';
const backgrounds = [
  '#733cfa',
  '#15dafa',
  '#fe4197',
  '#ffa514',
  '#2179ff',
  '#a2f72e',
  '#ff534d',
  '#ffdc28',
] as const;
interface Portrait {
  layers: Art;
  tilt: number;
  url?: string;
  canvas?: HTMLCanvasElement;
}
const portraits = new Map<string, Portrait>();

function generator(seed: string) {
  let n = 2166136261;
  for (const char of seed) n = Math.imul(n ^ char.charCodeAt(0), 16777619);
  // Mix consecutive identities (Bot_1, Bot_2, ...) before drawing each trait.
  return <T>(choices: readonly [T, ...T[]]): T => {
    n = (n + 0x9e3779b9) | 0;
    let x = Math.imul(n ^ (n >>> 16), 0x21f0aaad);
    x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
    return choices[((x ^ (x >>> 15)) >>> 0) % choices.length] ?? choices[0];
  };
}
type PickTrait = ReturnType<typeof generator>;

interface Layer {
  d: string;
  fill: string;
  stroke: number;
  outline: string;
  mirrored?: boolean;
}
type Art = Layer[];
function path(d: string, fill: string, stroke = 0, outline = ink): Art {
  return [{ d, fill, stroke, outline }];
}
function oval(x: number, y: number, rx: number, ry: number, fill: string, stroke = 0) {
  return path(
    `M${x - rx} ${y}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`,
    fill,
    stroke,
  );
}
function rect(
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  fill: string,
  stroke = 0,
) {
  const r = Math.min(w / 2, h / 2, radius);
  return path(
    `M${x + r} ${y}H${x + w - r}q${r} 0 ${r} ${r}V${y + h - r}q0 ${r} ${-r} ${r}H${x + r}q${-r} 0 ${-r} ${-r}V${y + r}q0 ${-r} ${r} ${-r}Z`,
    fill,
    stroke,
  );
}
function pair(...parts: Art[]): Art {
  const left = parts.flat();
  return [
    ...left,
    ...left.map(({ d, fill, stroke, outline }) => ({ d, fill, stroke, outline, mirrored: true })),
  ];
}
function group(...parts: Art[]): Art {
  return parts.flat();
}

const animals = [
  'Renard',
  'Chat',
  'Panda',
  'Lapin',
  'Grenouille',
  'Chien',
  'Manchot',
  'Tigre',
] as const;
const speciesList = ['fox', 'cat', 'panda', 'bunny', 'frog', 'pup', 'penguin', 'tiger'] as const;
function animal(seed: string, pick: PickTrait) {
  const choice = Number(/^pet([0-7])-/.exec(seed)?.[1]);
  return speciesList[choice] ?? pick(speciesList);
}

export function portraitOptions(seed: string) {
  // Keep the current selection even for identities created before the picker.
  const current = animal(seed, generator(`player/${seed}`));
  const base = seed.replace(/^pet[0-7]-/, '').slice(0, 59);
  return speciesList.map((species, index) => ({
    seed: species === current ? seed : `pet${index}-${base}`,
    label: animals[index] ?? 'Mascotte',
  }));
}

function mascot(pick: PickTrait, species: (typeof speciesList)[number]) {
  const warm = pick(['#ff8b27', '#ffc328', '#ff6456', '#f79962'] as const);
  const cool = pick(['#bea2ff', '#70e7ee', '#ffadd6', '#fff5dc', '#9ab7ff'] as const);
  const body = {
    fox: warm,
    cat: pick([cool, warm]),
    panda: paper,
    bunny: cool,
    frog: pick(['#8fe63b', '#3ed885', '#53e1be', '#ceef43'] as const),
    pup: pick([warm, cool]),
    penguin: pick(['#34336a', '#343c56', '#145597'] as const),
    tiger: warm,
  }[species];
  const blush = pick(['#ff6587', '#fa776c', '#ff78a2'] as const);
  const shadow = '#10183a';
  let ears: Art = [];
  let fur: Art = [];
  let front: Art = [];
  let eyesY = 54;
  const roundFace = path('M10 60C10 38 25 21 50 21S90 38 90 60Q96 88 50 90Q4 88 10 60Z', body, 4.6);
  let head = roundFace;
  switch (species) {
    case 'cat':
    case 'fox':
      head = path(
        'M12 47L16 15Q17 9 23 13L40 25Q50 22 60 25L77 13Q83 9 84 15L88 47L94 65Q83 88 50 90Q17 88 6 65Z',
        body,
        4.6,
      );
      fur = pair(path('M21 39L22 20L35 30Z', blush));
      if (species === 'fox') {
        fur.push(...pair(path('M10 59Q26 54 50 73V88Q18 86 9 65Z', paper)));
        fur.push(...path('M43 32Q50 38 57 32L50 49Z', paper));
      } else {
        fur.push(...path('M38 27L42 38L46 26L50 41L54 26L59 38L62 27Q50 23 38 27', ink));
        front = pair(path('M20 65L7 63M21 71L10 75', 'none', 3.6));
      }
      break;
    case 'panda':
      ears = pair(oval(21, 27, 17, 17, ink), oval(21, 27, 9, 9, blush));
      fur = pair(oval(31, 53, 14, 16, shadow));
      break;
    case 'bunny':
      ears = pair(oval(33, 24, 12, 24, body, 4), oval(33, 22, 5, 16, blush));
      head = oval(50, 60, 40, 32, body, 4.5);
      eyesY = 56;
      break;
    case 'pup':
      ears = pair(path('M42 25Q11 3 4 43Q0 77 19 68L32 44Z', '#633843', 4));
      fur = group(oval(32, 51, 17, 21, warm), oval(50, 72, 22, 15, paper));
      break;
    case 'frog':
      head = oval(50, 62, 43, 30, body, 4.5);
      fur = group(
        pair(oval(31, 39, 19, 21, body, 4.5), oval(31, 39, 13, 15, paper)),
        oval(50, 76, 30, 13, paper),
      );
      eyesY = 40;
      break;
    case 'penguin':
      head = oval(50, 59, 40, 45, body, 4);
      fur = path('M50 41C18 6 -4 88 50 88S82 6 50 41Z', paper);
      break;
    case 'tiger':
      ears = pair(oval(22, 28, 15, 16, body, 4), oval(22, 28, 9, 10, ink));
      fur = group(
        pair(path('M13 49L26 54L12 57M13 61L25 65L15 69M28 30L41 40L36 26', ink)),
        path('M44 24L50 44L56 24Z', ink),
        oval(50, 72, 23, 14, paper),
      );
      break;
  }
  const eyeX = pick([31, 32, 33, 34] as const);
  const wink = pick([false, false, false, false, true] as const);
  function eye(x: number) {
    const panda = species === 'panda';
    const color = panda ? paper : ink;
    if (wink && x > 50) {
      return path(`M${x - 6} ${eyesY + 1}q6 -9 12 0`, 'none', 5, color);
    }
    return group(
      oval(x, eyesY, 7, 9, color),
      oval(x - 1.6, eyesY - 3, 2.7, 2.7, panda ? ink : paper),
    );
  }
  const cheeks = pair(oval(23, eyesY + 11, 6, 3.8, blush));
  const mouth =
    species === 'penguin'
      ? path('M39 66Q50 58 61 66L50 77Z', '#ff9718', 3)
      : species === 'frog'
        ? path('M31 62Q50 80 69 62', 'none', 4.5)
        : group(
            path('M43 63Q50 60 57 63Q57 68 50 70Q43 68 43 63', ink),
            pick([
              path('M40 72Q44 79 50 71Q56 79 60 72', 'none', 3.6),
              path('M42 71H58Q57 85 50 82Q43 85 42 71Z', blush, 3),
              path('M45 73Q50 80 55 73', 'none', 4),
            ]),
          );
  const accessory = pick([
    [],
    [],
    [],
    group(
      path('M32 25L28 8L42 15L50 4L58 15L72 8L68 25Z', '#ffdc2f', 3.5),
      oval(50, 18, 3, 3, '#ff496b'),
    ),
    group(
      path('M65 27L53 17Q48 25 53 35L65 30L78 37Q83 25 79 17Z', blush, 3),
      oval(65, 27, 6, 6, '#ffe448', 3),
    ),
    path('M33 25Q33 11 50 17Q62 4 69 16Q68 30 55 28Q45 27 33 25Z', '#9bf82f', 3),
  ]);
  return group(ears, head, fur, cheeks, eye(eyeX), eye(100 - eyeX), mouth, front, accessory);
}

function droid(pick: PickTrait) {
  const shell = pick([
    '#edfaff',
    '#ffc229',
    '#ff6e25',
    '#7bf0cc',
    '#ec92ff',
    '#71acff',
    '#ff587c',
  ] as const);
  const led = pick(['#2ffaff', '#fff550', '#a4ff4e', '#ff73ce', '#fafaff'] as const);
  const ears = pair(
    pick([
      rect(2, 43, 17, 28, 5, shell, 4),
      path('M17 49L4 29L5 64L20 72Z', shell, 4),
      oval(12, 56, 10, 14, led, 4),
    ]),
  );
  const antenna = pick([
    group(path('M50 30V13', 'none', 6), oval(50, 13, 7, 7, led, 4)),
    pair(path('M32 29L24 15', 'none', 5), oval(24, 15, 6, 6, led, 3)),
    path('M39 27L52 7L53 15L65 14L52 30Z', led, 4),
    rect(36, 10, 28, 19, 7, led, 4),
  ]);
  const helmet = pick([9, 19, 31] as const);
  const visor = pick([8, 17, 23] as const);
  const optics = pick([
    pair(rect(27, 42, 12, 21, 6, led)),
    pair(path('M22 43L42 49L40 58L24 56Z', led)),
    pair(path('M22 57L32 44L43 57L39 61L32 54L26 61Z', led)),
    group(oval(50, 52, 15, 15, led), oval(50, 52, 8, 8, ink), oval(53, 49, 3, 3, paper)),
    group(rect(24, 47, 52, 10, 5, led), rect(34, 47, 12, 10, 3, paper)),
  ]);
  const grill = pick([
    path('M40 77H60', 'none', 5),
    group(pair(oval(41, 77, 2.5, 2.5, ink)), oval(50, 77, 2.5, 2.5, ink)),
    path('M39 76L45 80H55L61 76', 'none', 4),
  ]);
  return group(
    antenna,
    ears,
    rect(11, 23, 78, 66, helmet, shell, 5),
    rect(16, 30, 68, 42, visor + 3, '#222454', 3),
    rect(19, 34, 62, 34, visor, '#091325'),
    optics,
    grill,
    path('M30 28H50', 'none', 3, paper),
  );
}

export function portrait(seed: string, bot: boolean): Portrait {
  const key = `${bot ? 'bot' : 'player'}/${seed}`;
  const cached = portraits.get(key);
  if (cached) return cached;
  const pick = generator(key);
  const species = animal(seed, pick);
  const bg = pick(backgrounds);
  const tilt = pick([-10, -6, 0, 6, 10] as const);
  const face = bot ? droid(pick) : mascot(pick, species);
  const layers = group(
    path('M0 0H100V100H0Z', bg),
    path('M0 50L60 0H82L0 76ZM17 100L100 26V50L40 100Z', '#ffffff38'),
    face,
  );
  const result = { layers, tilt };
  if (portraits.size >= 512) portraits.delete(portraits.keys().next().value ?? '');
  portraits.set(key, result);
  return result;
}

// Both renderers use the exact same paths. Only the face rotates, not the backdrop.
export function portraitUrl(p: Portrait) {
  if (!p.url) {
    const paths = p.layers.map(({ d, fill, stroke, outline, mirrored }, i) => {
      const rotate = i >= 2 ? `rotate(${p.tilt} 50 50)` : '';
      const mirror = mirrored ? 'translate(100 0) scale(-1 1)' : '';
      return `<path transform="${rotate} ${mirror}" d="${d}" fill="${fill}" stroke="${outline}" stroke-width="${stroke}"/>`;
    });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="192" height="192" viewBox="0 0 100 100" stroke-linecap="round" stroke-linejoin="round">${paths.join('')}</svg>`;
    p.url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }
  return p.url;
}

// Rasterize once synchronously. A player joining mid-frame never gets a blank pawn.
export function portraitCanvas(p: Portrait) {
  if (p.canvas) return p.canvas;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 160;
  const c = canvas.getContext('2d');
  if (!c) return null;
  c.scale(canvas.width / 100, canvas.height / 100);
  c.lineCap = c.lineJoin = 'round';
  p.layers.forEach(({ d, fill, stroke, outline, mirrored }, i) => {
    if (i === 2) {
      c.translate(50, 50);
      c.rotate((p.tilt * Math.PI) / 180);
      c.translate(-50, -50);
    }
    c.save();
    if (mirrored) {
      c.translate(100, 0);
      c.scale(-1, 1);
    }
    const shape = new Path2D(d);
    if (fill !== 'none') {
      c.fillStyle = fill;
      // oxlint-disable-next-line unicorn/no-array-fill-with-reference-type -- Canvas path, not an array.
      c.fill(shape);
    }
    if (stroke) {
      c.lineWidth = stroke;
      c.strokeStyle = outline;
      c.stroke(shape);
    }
    c.restore();
  });
  p.canvas = canvas;
  return canvas;
}
