// Effects that use the whole interface of the particle systems: the module in the simulator against WLED's own FXparticleSystem.cpp in the native
// build. The 31 built-in effects use only a part of the functions and of their arguments. First the effects of particles_by_hand/, which do unusual
// things (move the walls, exchange arrays, use the result -1 of sprayEmit(), ...), then random ones.
//   node particle_api.mjs [--effects=200] [--seed=1] [--frames=40] [--keep=<name>]      --keep: prints the source of one effect, e.g. --keep=mode_p2_7
// Needs the source tree of ../ref/make.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { nextRandom } from '../../abi.mjs';
import { createSim } from '../../sim/sim.js';
import { FLAGS, TREE } from '../ref/make.mjs';
import { check, COMPILERS, geometry, HERE, hostWasm, options, read } from './common.mjs';

const exec = promisify(execFile), number = +options.effects || 200, frames = +options.frames || 40;
let state = (+options.seed || 1) * 104729;
const random = n => (state = nextRandom(state)) % n, oneOf = list => list[random(list.length)], chance = percent => random(100) < percent;
const between = (low, high) => low + random(high - low + 1), byte = () => oneOf([0, 1, 127, 128, 254, 255, random(256), random(256)]), speed = () => between(-120, 120), bool = () => oneOf(['true', 'false']);
const force = () => oneOf([0, 1, -1, 8, 15, 16, 17, -16, -40, 127, between(-127, 127)]);
const angle = () => oneOf([0, 16384, 32768, 49152, random(65536)]) + (chance(50) ? ' + SEGENV.call * 300' : '');

// ---------- statements ----------
function settings2D() {
  return oneOf([
    () => `PartSys->setWrapX(${bool()});`, () => `PartSys->setWrapY(${bool()});`, () => `PartSys->setBounceX(${bool()});`, () => `PartSys->setBounceY(${bool()});`,
    () => `PartSys->setKillOutOfBounds(${bool()});`, () => `PartSys->setColorByAge(${bool()});`, () => `PartSys->setMotionBlur(${byte()});`, () => `PartSys->setSmearBlur(${byte()});`,
    () => `PartSys->setParticleSize(${byte()});`, () => `PartSys->setGravity(${oneOf(['', force()])});`, () => `PartSys->setWallHardness(${byte()});`, () => `PartSys->setWallRoughness(${byte()});`,
    () => `PartSys->setCollisionHardness(${byte()});`, () => `PartSys->enableParticleCollisions(${bool()}${chance(60) ? `, ${byte()}` : ''});`, () => `PartSys->setUsedParticles(${byte()});`,
  ])();
}
function settings1D() {
  return oneOf([
    () => `PartSys->setWrap(${bool()});`, () => `PartSys->setBounce(${bool()});`, () => `PartSys->setKillOutOfBounds(${bool()});`, () => `PartSys->setColorByAge(${bool()});`,
    () => `PartSys->setColorByPosition(${bool()});`, () => `PartSys->setMotionBlur(${byte()});`, () => `PartSys->setSmearBlur(${byte()});`, () => `PartSys->setParticleSize(${byte()});`,
    () => `PartSys->setGravity(${oneOf(['', force()])});`, () => `PartSys->setWallHardness(${byte()});`,
    () => `PartSys->enableParticleCollisions(${bool()}${chance(60) ? `, ${byte()}` : ''});`, () => `PartSys->setUsedParticles(${byte()});`,
  ])();
}
const FLAGS2D = ['collide', 'perpetual', 'custom1', 'custom2'], FLAGS1D = ['collide', 'perpetual', 'reversegrav', 'fixed', 'custom1'];
const life = () => { const low = between(0, 200); return `minLife = ${low}; SRC.maxLife = ${low + between(1, 300)};`; };
function source(two) {
  return oneOf([
    () => `SRC.${life()}`, () => `SRC.source.x = hw_random16(PartSys->maxX);`, () => (two ? 'SRC.source.y = hw_random16(PartSys->maxY);' : `SRC.source.x = PartSys->maxX / ${between(1, 4)};`),
    () => `SRC.source.hue = ${oneOf(['hw_random8()', 'SEGENV.call * 5', byte()])};`, () => (two ? `SRC.source.sat = ${byte()};` : `SRC.sat = ${byte()};`), () => `SRC.source.ttl = ${between(0, 400)};`,
    () => `SRC.source.vx = ${speed()};`, () => (two ? `SRC.source.vy = ${speed()}; SRC.vx = ${speed()}; SRC.vy = ${speed()};` : `SRC.v = ${speed()};`), () => `SRC.var = ${between(0, 60)};`, () => `SRC.size = ${byte()};`,
    () => `SRC.sourceFlags.${oneOf(two ? FLAGS2D : FLAGS1D)} = ${bool()};`,
  ])().replaceAll('SRC', 'src');
}
const LOOP = 'for (uint32_t i = 0; i < PartSys->usedParticles; i++) ';
function action2D(advanced, sizecontrol) {
  const one = `hw_random16(PartSys->usedParticles)`, list = [
    () => `for (int n = ${between(1, 6)}; n > 0; n--) result += PartSys->sprayEmit(src);`, () => `for (int n = ${between(1, 20)}; n > 0; n--) result += PartSys->sprayEmit(src);`,
    () => `PartSys->flameEmit(src);`, () => `result += PartSys->angleEmit(src, ${angle()}, ${between(-120, 120)});`,
    () => `{ const uint16_t a = hw_random16(); const int s = hw_random8(5, 60); for (int n = 0; n < 12; n++) PartSys->angleEmit(src, a + n * 5461, s); }`,
    () => `PartSys->applyForce(int8_t(${force()}), int8_t(${force()}));`, () => `PartSys->applyAngleForce(int8_t(${force()}), ${angle()});`, () => `PartSys->applyFriction(${byte()});`,
    () => `PartSys->applyGravity(src.source);`, () => `PartSys->particleMoveUpdate(src.source, src.sourceFlags);`, () => `PartSys->particleMoveUpdate(src.source, src.sourceFlags, &moves);`,
    () => `{ PSparticle &p = PartSys->particles[${one}]; PartSys->applyForce(p, ${force()}, ${force()}, counter); }`, () => `{ PSparticle &p = PartSys->particles[${one}]; PartSys->applyAngleForce(p, ${force()}, ${angle()}, counter); }`,
    () => `{ PSparticle &p = PartSys->particles[${one}]; PartSys->applyFriction(p, ${byte()}); }`, () => `${LOOP}if (PartSys->particles[i].ttl > ${between(20, 300)}) PartSys->particles[i].hue += ${between(1, 9)};`,
    () => `${LOOP}{ PSparticle &p = PartSys->particles[i]; if (!p.ttl && i % ${between(2, 9)} == 0) { p.x = i * 37 % PartSys->maxX; p.y = i * 91 % PartSys->maxY; p.vx = ${speed()}; p.vy = i % 90; p.ttl = ${between(1, 400)}; p.hue = i; p.sat = ${byte()}; } }`,
    () => `PartSys->particleFlags[${one}].${oneOf(FLAGS2D)} = ${bool()};`, () => `${LOOP}PartSys->particleFlags[i].collide = i % ${between(1, 5)} == 0;`,
    () => `result += PartSys->maxX + PartSys->maxY * 3 + PartSys->maxXpixel + PartSys->maxYpixel + PartSys->numSources + PartSys->usedParticles;`,
  ];
  if (advanced) list.push(
    () => `${LOOP}PartSys->advPartProps[i].size = i ${oneOf(['*', '%'])} ${between(1, 40)};`, () => `PartSys->perParticleSize = true;`, () => `PartSys->perParticleSize = ${bool()};`, () => `PartSys->applyForce(uint32_t(${one}), ${force()}, ${force()});`,
    () => `PartSys->applyAngleForce(uint32_t(${one}), ${force()}, ${angle()});`, () => `${LOOP}PartSys->pointAttractor(i, src.source, ${byte()}, ${bool()});`,
    () => `{ const uint32_t i = ${one}; PartSys->particleMoveUpdate(PartSys->particles[i], PartSys->particleFlags[i], nullptr, &PartSys->advPartProps[i]); }`);
  if (sizecontrol) for (let i = 0; i < 3; i++) list.push(() => {
    const field = oneOf(['asymmetry', 'asymdir', 'maxsize', 'minsize', 'growspeed', 'shrinkspeed', 'wobblespeed', 'grow', 'shrink', 'pulsate', 'wobble']);
    return `${LOOP}PartSys->advPartSize[i].${field} = ${/speed/.test(field) ? random(16) : /size|asym/.test(field) ? byte() : bool()};`;
  });
  return oneOf(list)();
}
function action1D(advanced) {
  const one = `hw_random16(PartSys->usedParticles)`, list = [
    () => `for (int n = ${between(1, 6)}; n > 0; n--) result += PartSys->sprayEmit(src);`, () => `result += PartSys->sprayEmit(src);`,
    () => `PartSys->applyForce(int8_t(${force()}));`, () => `PartSys->applyFriction(${byte()});`, () => `PartSys->applyGravity(src.source, src.sourceFlags);`,
    () => `PartSys->particleMoveUpdate(src.source, src.sourceFlags);`, () => `PartSys->particleMoveUpdate(src.source, src.sourceFlags, &moves);`,
    () => `{ PSparticle1D &p = PartSys->particles[${one}]; PartSys->applyForce(p, ${force()}, counter); }`, () => `${LOOP}if (PartSys->particles[i].ttl > ${between(20, 300)}) PartSys->particles[i].hue += ${between(1, 9)};`,
    () => `${LOOP}{ PSparticle1D &p = PartSys->particles[i]; if (!p.ttl && i % ${between(2, 9)} == 0) { p.x = i * 37 % PartSys->maxX; p.vx = ${speed()}; p.ttl = ${between(1, 400)}; p.hue = i; } }`,
    () => `PartSys->particleFlags[${one}].${oneOf(FLAGS1D)} = ${bool()};`, () => `${LOOP}PartSys->particleFlags[i].collide = i % ${between(1, 5)} == 0;`,
    () => `result += PartSys->maxX + PartSys->maxXpixel + PartSys->numSources + PartSys->usedParticles;`,
  ];
  if (advanced) list.push(
    () => `${LOOP}PartSys->advPartProps[i].size = i ${oneOf(['*', '%'])} ${between(1, 40)};`, () => `PartSys->perParticleSize = true;`, () => `${LOOP}PartSys->advPartProps[i].sat = i * ${between(1, 40)};`, () => `PartSys->perParticleSize = ${bool()};`,
    () => `{ const uint32_t i = ${one}; PartSys->particleMoveUpdate(PartSys->particles[i], PartSys->particleFlags[i], nullptr, &PartSys->advPartProps[i]); }`);
  return oneOf(list)();
}

// All that a system knows about its particles and sources, as one number in each picture: small errors would stay invisible otherwise
const CHECKSUM = `static uint32_t mix(uint32_t sum, uint32_t value) { return (sum ^ value) * 0x01000193; }
static uint32_t checksum(ParticleSystem2D *s) {
  uint32_t sum = s->usedParticles;
  for (uint32_t i = 0; i < s->usedParticles; i++) {
    const PSparticle &p = s->particles[i];
    sum = mix(mix(mix(mix(mix(mix(mix(mix(sum, p.x), p.y), p.ttl), p.vx), p.vy), p.hue), p.sat), s->particleFlags[i].asByte);
    if (s->advPartProps != nullptr) sum = mix(mix(sum, s->advPartProps[i].size), s->advPartProps[i].forcecounter);
  }
  for (uint32_t i = 0; i < s->numSources; i++) {
    const PSparticle &p = s->sources[i].source;
    sum = mix(mix(mix(mix(mix(mix(mix(sum, p.x), p.y), p.ttl), p.vx), p.vy), p.hue), s->sources[i].sourceFlags.asByte);
  }
  return sum;
}
static uint32_t checksum(ParticleSystem1D *s) {
  uint32_t sum = s->usedParticles;
  for (uint32_t i = 0; i < s->usedParticles; i++) {
    const PSparticle1D &p = s->particles[i];
    sum = mix(mix(mix(mix(mix(sum, p.x), p.ttl), p.vx), p.hue), s->particleFlags[i].asByte);
    if (s->advPartProps != nullptr) sum = mix(mix(sum, s->advPartProps[i].size), s->advPartProps[i].sat);
  }
  for (uint32_t i = 0; i < s->numSources; i++) sum = mix(mix(mix(sum, s->sources[i].source.x), s->sources[i].source.vx), s->sources[i].sourceFlags.asByte);
  return sum;
}
`;

// ---------- one effect ----------
const list = (n, make) => Array.from({ length: n }, make);
function effect(name, two) {
  const advanced = chance(45), sizecontrol = two && advanced && chance(50), sources = between(1, 6), own = oneOf([0, 8, 40]), d = two ? '2D' : '1D', type = `ParticleSystem${d}`;
  const setting = two ? settings2D : settings1D, action = () => (two ? action2D(advanced, sizecontrol) : action1D(advanced));
  const args = two ? `${sources}, ${own}, ${advanced}, ${sizecontrol}` : `${sources}, ${byte() | 31}, ${own}, ${advanced}`;
  const sometimes = text => (chance(35) ? text : `if (SEGENV.call % ${between(2, 9)} == ${random(2)}) ${/^(for|\{|if)/.test(text) || !text.includes('; ') ? text : `{ ${text} }`}`);
  const start = [...list(sources, (_, i) => `{ PSsource${two ? '' : '1D'} &src = PartSys->sources[${i}]; src.minLife = 40; src.maxLife = 160; src.source.x = ${random(700)}; src.source.vx = ${speed()}; ${two ? `src.source.y = ${random(700)}; src.source.vy = ${speed()}; ` : ''}${list(4, () => source(two)).join(' ')} }`), ...list(between(3, 12), setting)];
  return `void ${name}(void) {
  ${type} *PartSys = nullptr;
  if (SEGENV.call == 0) {
    if (!initParticleSystem${d}(PartSys, ${args})) FX_FALLBACK_STATIC;
    ${start.join('\n    ')}
  } else PartSys = reinterpret_cast<${type} *>(SEGENV.data);
  if (PartSys == nullptr) FX_FALLBACK_STATIC;
  PartSys->updateSystem();
  PSsettings${d} moves; moves.asByte = ${random(256)};
  int32_t result = 0; uint8_t counter = SEGENV.aux0;
  PSsource${two ? '' : '1D'} &src = PartSys->sources[SEGENV.call % PartSys->numSources];
  ${list(between(3, 9), () => sometimes(oneOf([action, action, action, setting, () => source(two)])())).join('\n  ')}
  ${chance(60) ? `for (uint32_t i = 0; i < PartSys->numSources; i++) if (PartSys->sources[i].source.ttl == 0) PartSys->sources[i].source.ttl = ${between(1, 300)}; else PartSys->${oneOf([`particleMoveUpdate(PartSys->sources[i].source, PartSys->sources[i].sourceFlags${chance(50) ? ', &moves' : ''})`, two ? 'applyGravity(PartSys->sources[i].source)' : 'applyGravity(PartSys->sources[i].source, PartSys->sources[i].sourceFlags)'])};` : ''}
  SEGENV.aux0 = counter;${own ? `\n  PartSys->PSdataEnd[SEGENV.call % ${own}] += result; SEGENV.aux1 += PartSys->PSdataEnd[${own - 1}];` : ''}
  PartSys->${two && chance(12) ? `updateFire(${byte()})` : 'update()'};
  SEGMENT.setPixelColor(int(SEGLEN / 2), (uint32_t(result) ^ SEGENV.aux1) + (checksum(PartSys) >> 8));
}
`;
}
const byHand = fs.readdirSync(path.join(HERE, 'particles_by_hand')).flatMap(file => {
  const [shared, ...effects] = read('tests/sim/particles_by_hand/' + file).split(/^(?=void mode_\w+\()/m);
  return effects.map(text => ({ name: /mode_\w+/.exec(text)[0], two: file.startsWith('2d'), text: shared + text }));
});
// Undefined in WLED: setSize() with more pixels than there are, or the data of the effect is at other addresses (24x11 without mapping)
const UNDEFINED = ['mode_z_longer 11 0', 'mode_z_longer 24x11 4', 'mode_j_sizebig 24x11 4', 'mode_i_again 24x11 0', 'mode_m_numsources 24x11 0', 'mode_z_sources 24x11 0'];
const all = [...byHand, ...list(number, (_, i) => { const two = i % 2 === 0, name = `mode_p${two ? 2 : 1}_${i}`; return { name, two, text: effect(name, two) }; })];
if (options.keep) { console.log(CHECKSUM + all.find(e => e.name === options.keep)?.text); process.exit(); }

// ---------- native ----------
// 11 LEDs: on shorter strips WLED's result is undefined if large particles come back on the other side
const SIZES = { true: ['16x16', '32x12', '8x8', '40x64'], false: ['60', '300', '11', '24x11'] }, settings = [0, 1, 2, 3, 4].map(map => ({ palette: 11, speed: 128, intensity: 128, custom1: 128, custom2: 128, custom3: 16, check1: 0, check2: 0, check3: 0, map1D2D: map }));
const DIR = path.join(TREE, '..'), bin = path.join(DIR, 'papi'), began = performance.now();
fs.writeFileSync(path.join(TREE, 'papi.inc'), CHECKSUM + all.map(e => `#undef BEGIN\n#undef NEXT\n#undef SRC\nnamespace of_${e.name} {\n${e.text}}`).join('\n') + `\n#define EXTRA_EFFECTS ${all.map(e => `{"${e.name}", of_${e.name}::${e.name}}`).join(', ')}\n`);
await exec('g++', [...FLAGS.map(f => (f === '-O2' ? '-O1' : f)), '-DEXTRA="papi.inc"', '-fno-access-control', 'native.cpp', 'wled_effect.o', '-o', bin], { cwd: TREE });
const built = performance.now(), want = {};
await Promise.all([true, false].flatMap(two => SIZES[two].flatMap(size => settings.slice(0, two ? 1 : size.includes('x') ? 5 : 1).map(async s => {
  const { stdout } = await exec(bin, [String(frames), 'set=' + Object.values(s).join(), size], { maxBuffer: 1 << 26 });
  for (const line of stdout.trim().split('\n')) { const [name, , hash] = line.split(' '); want[`${name} ${size} ${s.map1D2D}`] = hash; }
}))));
const ran = performance.now();

// ---------- modules ----------
const compile = await COMPILERS.wfxc(), sim = await createSim({ hostWasm: hostWasm() }), count = { same: 0, different: 0, stopped: 0, crash: 0 };
for (const { name, two, text } of all) {
  const r = await compile(CHECKSUM + text + `static const char _data_FX_${name.toUpperCase()}[] PROGMEM = "${name}@;;!;${two ? 2 : 1};pal=11";\n`);
  if (!r.ok) { check(false, `${name}: ${r.diagnostics.find(d => d.severity === 'error')?.message}`); continue; }
  sim.load(r.wasm);
  for (const size of SIZES[two]) for (const s of settings.slice(0, two ? 1 : size.includes('x') ? 5 : 1)) {
    const native = want[`${name} ${size} ${s.map1D2D}`]; let got, why = '';
    if (UNDEFINED.includes(`${name} ${size} ${s.map1D2D}`)) continue;
    try { got = sim.bench({ ...geometry(size), frames, ...s }).hex; } catch (e) { if (e.code === undefined) throw e; got = 'trap'; why = e.message; }
    const kind = got === native ? 'same' : native?.startsWith('crash') ? 'crash' : got === 'trap' ? 'stopped' : 'different';
    count[kind]++;
    if (kind !== 'same') console.log(`${kind.padEnd(10)} ${name} ${size} mapping ${s.map1D2D}: WLED ${native}, module ${got} ${why}`);
  }
}
const seconds = (a, b) => ((b - a) / 1000).toFixed(1);
console.log(`built in ${seconds(began, built)} s, WLED ${seconds(built, ran)} s, modules ${seconds(ran, performance.now())} s`);
check(!count.different && !count.stopped, `${byHand.length} effects made by hand and ${number} random ones with the whole interface of the particle systems, ${frames} frames each: ${Object.entries(count).map(([k, n]) => `${n} ${k}`).join(', ')}`);
