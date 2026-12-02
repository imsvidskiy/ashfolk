import { Vector3 } from "three";
import { FULL_TURN } from "../../shared/math.ts";
import type { VolumeNoise } from "../../shared/noise.ts";
import { computeSmoothNormals, displaceShape, type Shape, transformShape } from "./shape.ts";
import {
  capRing,
  connectRingChain,
  connectRings,
  POLE_RADIUS,
  type Ring,
  ShapeWriter,
  totalLengthOf,
} from "./shape-writer.ts";
import { type Triple, transformOf } from "./transforms.ts";

const GOLDEN_RATIO = (1 + Math.sqrt(5)) / 2;
const LENGTHWISE = transformOf({ rotation: [Math.PI / 2, 0, 0] });
const PLACEHOLDER_NORMAL = new Vector3(0, 1, 0);

const BOX_CORNERS: readonly (readonly [number, number])[] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

const ICOSAHEDRON_VERTICES: readonly (readonly [number, number, number])[] = [
  [-1, GOLDEN_RATIO, 0],
  [1, GOLDEN_RATIO, 0],
  [-1, -GOLDEN_RATIO, 0],
  [1, -GOLDEN_RATIO, 0],
  [0, -1, GOLDEN_RATIO],
  [0, 1, GOLDEN_RATIO],
  [0, -1, -GOLDEN_RATIO],
  [0, 1, -GOLDEN_RATIO],
  [GOLDEN_RATIO, 0, -1],
  [GOLDEN_RATIO, 0, 1],
  [-GOLDEN_RATIO, 0, -1],
  [-GOLDEN_RATIO, 0, 1],
];

const ICOSAHEDRON_FACES: readonly (readonly [number, number, number])[] = [
  [0, 11, 5],
  [0, 5, 1],
  [0, 1, 7],
  [0, 7, 10],
  [0, 10, 11],
  [1, 5, 9],
  [5, 11, 4],
  [11, 10, 2],
  [10, 7, 6],
  [7, 1, 8],
  [3, 9, 4],
  [3, 4, 2],
  [3, 2, 6],
  [3, 6, 8],
  [3, 8, 9],
  [4, 9, 5],
  [2, 4, 11],
  [6, 2, 10],
  [8, 6, 7],
  [9, 8, 1],
];

interface BoxFace {
  normal: Vector3;
  tangentU: Vector3;
  tangentV: Vector3;
}

const BOX_FACES: readonly BoxFace[] = [
  { normal: new Vector3(1, 0, 0), tangentU: new Vector3(0, 1, 0), tangentV: new Vector3(0, 0, 1) },
  { normal: new Vector3(-1, 0, 0), tangentU: new Vector3(0, 0, 1), tangentV: new Vector3(0, 1, 0) },
  { normal: new Vector3(0, 1, 0), tangentU: new Vector3(0, 0, 1), tangentV: new Vector3(1, 0, 0) },
  { normal: new Vector3(0, -1, 0), tangentU: new Vector3(1, 0, 0), tangentV: new Vector3(0, 0, 1) },
  { normal: new Vector3(0, 0, 1), tangentU: new Vector3(1, 0, 0), tangentV: new Vector3(0, 1, 0) },
  { normal: new Vector3(0, 0, -1), tangentU: new Vector3(0, 1, 0), tangentV: new Vector3(1, 0, 0) },
];

export interface ProfilePoint {
  readonly radius: number;
  readonly y: number;
}

interface ProfileNormal {
  radial: number;
  vertical: number;
}

export interface LoftSection {
  readonly centerX?: number;
  readonly centerZ?: number;
  readonly radiusX: number;
  readonly radiusZ: number;
  readonly ripple?: (around: number) => number;
  readonly y: number;
}

interface PanelOptions {
  readonly angularSegments: number;
  readonly endAngle: number;
  readonly sections: readonly LoftSection[];
  readonly startAngle: number;
  readonly thickness: number;
}

interface CylinderOptions {
  readonly height: number;
  readonly radialSegments?: number;
  readonly radiusBottom: number;
  readonly radiusTop: number;
}

interface BlobOptions {
  readonly detail?: number;
  readonly frequency?: number;
  readonly noise: VolumeNoise;
  readonly offset?: Triple;
  readonly radius: number;
  readonly roughness?: number;
}

export interface BodySection {
  readonly centerX?: number;
  readonly centerY: number;
  readonly halfHeight: number;
  readonly halfWidth: number;
  readonly z: number;
}

function profileNormal(profile: readonly ProfilePoint[], index: number): ProfileNormal {
  const previous = profile[Math.max(0, index - 1)];
  const next = profile[Math.min(profile.length - 1, index + 1)];

  const tangentRadial = next.radius - previous.radius;
  const tangentVertical = next.y - previous.y;

  const length = Math.hypot(tangentRadial, tangentVertical);

  if (length === 0) {
    return { radial: 1, vertical: 0 };
  }

  return { radial: tangentVertical / length, vertical: -tangentRadial / length };
}

function profileLengths(profile: readonly ProfilePoint[]): number[] {
  const lengths = [0];

  for (let index = 1; index < profile.length; index += 1) {
    const step = Math.hypot(profile[index].radius - profile[index - 1].radius, profile[index].y - profile[index - 1].y);

    lengths.push(lengths[index - 1] + step);
  }

  return lengths;
}

export function lathe(profile: readonly ProfilePoint[], segments: number): Shape {
  if (profile.length < 2) {
    throw new RangeError("A lathe profile needs at least two points");
  }

  const writer = new ShapeWriter();
  const lengths = profileLengths(profile);
  const rings: Ring[] = [];

  const totalLength = totalLengthOf(lengths);

  for (const [index, point] of profile.entries()) {
    const normal = profileNormal(profile, index);
    const along = lengths[index] / totalLength;

    rings.push(latheRing(writer, point, normal, along, segments));
  }

  connectRingChain(writer, rings);

  return writer.finish();
}

function latheRing(
  writer: ShapeWriter,
  point: ProfilePoint,
  normal: ProfileNormal,
  along: number,
  segments: number
): Ring {
  if (point.radius <= POLE_RADIUS) {
    const poleDirection = normal.vertical >= 0 ? 1 : -1;

    return [writer.vertex(new Vector3(0, point.y, 0), new Vector3(0, poleDirection, 0), along, 0)];
  }

  const ring: number[] = [];

  for (let segment = 0; segment < segments; segment += 1) {
    const angle = (segment / segments) * FULL_TURN;

    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);

    const position = new Vector3(point.radius * cosine, point.y, point.radius * sine);
    const direction = new Vector3(normal.radial * cosine, normal.vertical, normal.radial * sine).normalize();

    ring.push(writer.vertex(position, direction, along, segment / segments));
  }

  return ring;
}

export function sphere(radius: number, segments = 12, rings = 8): Shape {
  const profile: ProfilePoint[] = [];

  for (let ring = 0; ring <= rings; ring += 1) {
    const angle = (ring / rings) * Math.PI;

    profile.push({ radius: Math.sin(angle) * radius, y: -Math.cos(angle) * radius });
  }

  return lathe(profile, segments);
}

function noRipple(): number {
  return 1;
}

function sectionLengths(sections: readonly LoftSection[]): number[] {
  const lengths = [0];

  for (let index = 1; index < sections.length; index += 1) {
    const previous = sections[index - 1];
    const current = sections[index];

    const step = Math.hypot(
      current.y - previous.y,
      (current.radiusX + current.radiusZ - previous.radiusX - previous.radiusZ) / 2
    );

    lengths.push(lengths[index - 1] + step);
  }

  return lengths;
}

function loftRing(writer: ShapeWriter, section: LoftSection, along: number, columns: readonly number[]): Ring {
  const { centerX = 0, centerZ = 0, ripple = noRipple } = section;

  if (section.radiusX <= POLE_RADIUS && section.radiusZ <= POLE_RADIUS) {
    return [writer.vertex(new Vector3(centerX, section.y, centerZ), PLACEHOLDER_NORMAL, along, 0)];
  }

  const ring: number[] = [];

  for (const around of columns) {
    const angle = around * FULL_TURN;
    const scale = ripple(around);

    const position = new Vector3(
      centerX + section.radiusX * scale * Math.cos(angle),
      section.y,
      centerZ + section.radiusZ * scale * Math.sin(angle)
    );

    ring.push(writer.vertex(position, PLACEHOLDER_NORMAL, along, around));
  }

  return ring;
}

export function loft(sections: readonly LoftSection[], segments: number, extraColumns: readonly number[] = []): Shape {
  if (sections.length < 2) {
    throw new RangeError("A loft needs at least two sections");
  }

  const writer = new ShapeWriter();
  const lengths = sectionLengths(sections);
  const rings: Ring[] = [];

  const columns = Array.from({ length: segments }, (_value, index) => {
    return index / segments;
  });

  if (extraColumns.length > 0) {
    columns.push(...extraColumns);
    columns.sort((left, right) => {
      return left - right;
    });
  }

  const totalLength = totalLengthOf(lengths);

  for (const [index, section] of sections.entries()) {
    rings.push(loftRing(writer, section, lengths[index] / totalLength, columns));
  }

  connectRingChain(writer, rings);

  const shape = writer.finish();

  return { ...shape, normals: computeSmoothNormals(shape.positions, shape.indices) };
}

function panelRow(
  writer: ShapeWriter,
  section: LoftSection,
  options: PanelOptions,
  along: number,
  offset: number
): number[] {
  const { centerX = 0, centerZ = 0, ripple = noRipple } = section;
  const { angularSegments, endAngle, startAngle } = options;

  const row: number[] = [];

  for (let column = 0; column <= angularSegments; column += 1) {
    const around = column / angularSegments;

    const angle = startAngle + (endAngle - startAngle) * around;
    const scale = ripple(around);

    const position = new Vector3(
      centerX + (section.radiusX * scale + offset) * Math.cos(angle),
      section.y,
      centerZ + (section.radiusZ * scale + offset) * Math.sin(angle)
    );

    row.push(writer.vertex(position, PLACEHOLDER_NORMAL, along, around));
  }

  return row;
}

export function panel(options: PanelOptions): Shape {
  const { angularSegments, sections, thickness } = options;

  if (sections.length < 2) {
    throw new RangeError("A panel needs at least two sections");
  }

  const writer = new ShapeWriter();
  const lengths = sectionLengths(sections);

  const totalLength = totalLengthOf(lengths);

  const outer = sections.map((section, index) => {
    return panelRow(writer, section, options, lengths[index] / totalLength, thickness / 2);
  });
  const inner = sections.map((section, index) => {
    return panelRow(writer, section, options, lengths[index] / totalLength, -thickness / 2);
  });

  for (let row = 0; row < sections.length - 1; row += 1) {
    for (let column = 0; column < angularSegments; column += 1) {
      writer.triangle(outer[row][column], outer[row + 1][column], outer[row][column + 1]);
      writer.triangle(outer[row][column + 1], outer[row + 1][column], outer[row + 1][column + 1]);
      writer.triangle(inner[row][column], inner[row][column + 1], inner[row + 1][column]);
      writer.triangle(inner[row][column + 1], inner[row + 1][column + 1], inner[row + 1][column]);
    }

    const last = angularSegments;

    writer.triangle(outer[row][0], inner[row][0], outer[row + 1][0]);
    writer.triangle(inner[row][0], inner[row + 1][0], outer[row + 1][0]);
    writer.triangle(outer[row][last], outer[row + 1][last], inner[row][last]);
    writer.triangle(inner[row][last], outer[row + 1][last], inner[row + 1][last]);
  }

  const top = sections.length - 1;

  for (let column = 0; column < angularSegments; column += 1) {
    writer.triangle(outer[0][column], outer[0][column + 1], inner[0][column]);
    writer.triangle(inner[0][column], outer[0][column + 1], inner[0][column + 1]);
    writer.triangle(outer[top][column], inner[top][column], outer[top][column + 1]);
    writer.triangle(inner[top][column], inner[top][column + 1], outer[top][column + 1]);
  }

  const shape = writer.finish();

  return { ...shape, normals: computeSmoothNormals(shape.positions, shape.indices) };
}

export function cylinder(options: CylinderOptions): Shape {
  const { height, radialSegments = 8, radiusBottom, radiusTop } = options;

  const writer = new ShapeWriter();
  const slope = new Vector3(height, radiusBottom - radiusTop, 0).normalize();
  const normal = { radial: slope.x, vertical: slope.y };
  const base = latheRing(writer, { radius: radiusBottom, y: 0 }, normal, 0, radialSegments);

  if (radiusTop <= POLE_RADIUS && base.length > 1) {
    addConeTip(writer, base, height, normal);
  } else {
    connectRings(writer, base, latheRing(writer, { radius: radiusTop, y: height }, normal, 1, radialSegments));
  }

  if (radiusBottom > POLE_RADIUS) {
    addFlatCap(writer, radiusBottom, 0, radialSegments, false);
  }

  if (radiusTop > POLE_RADIUS) {
    addFlatCap(writer, radiusTop, height, radialSegments, true);
  }

  return writer.finish();
}

function addConeTip(writer: ShapeWriter, base: Ring, height: number, normal: ProfileNormal): void {
  for (let segment = 0; segment < base.length; segment += 1) {
    const middle = (segment + 0.5) / base.length;
    const angle = middle * FULL_TURN;
    const direction = new Vector3(normal.radial * Math.cos(angle), normal.vertical, normal.radial * Math.sin(angle));
    const tip = writer.vertex(new Vector3(0, height, 0), direction.normalize(), 1, middle);

    writer.triangle(base[segment], tip, base[(segment + 1) % base.length]);
  }
}

function addFlatCap(writer: ShapeWriter, radius: number, y: number, segments: number, isTop: boolean): void {
  const normal = new Vector3(0, isTop ? 1 : -1, 0);
  const along = isTop ? 1 : 0;
  const ring: number[] = [];

  const center = writer.vertex(new Vector3(0, y, 0), normal, along, 0);

  for (let segment = 0; segment < segments; segment += 1) {
    const angle = (segment / segments) * FULL_TURN;

    ring.push(writer.vertex(new Vector3(Math.cos(angle) * radius, y, Math.sin(angle) * radius), normal, along, 0));
  }

  capRing(writer, center, ring, isTop);
}

export function cone(radius: number, height: number, segments: number): Shape {
  return cylinder({ height, radialSegments: segments, radiusBottom: radius, radiusTop: 0 });
}

export function box(width: number, height: number, depth: number): Shape {
  const writer = new ShapeWriter();
  const halfSize = new Vector3(width / 2, height / 2, depth / 2);

  for (const face of BOX_FACES) {
    const corners = BOX_CORNERS.map(([signU, signV]) => {
      const position = face.normal
        .clone()
        .add(face.tangentU.clone().multiplyScalar(signU))
        .add(face.tangentV.clone().multiplyScalar(signV))
        .multiply(halfSize);

      return writer.vertex(position, face.normal, (position.y + halfSize.y) / Math.max(height, POLE_RADIUS), 0);
    });

    writer.triangle(corners[0], corners[1], corners[2]);
    writer.triangle(corners[0], corners[2], corners[3]);
  }

  return writer.finish();
}

export function icosphere(radius: number, detail = 1): Shape {
  const mesh = new IcosphereMesh();

  for (let level = 0; level < detail; level += 1) {
    mesh.subdivide();
  }

  const writer = new ShapeWriter();

  for (const point of mesh.points) {
    const around = (Math.atan2(point.z, point.x) / FULL_TURN + 1) % 1;

    writer.vertex(point.clone().multiplyScalar(radius), point, (point.y + 1) / 2, around);
  }

  for (const [first, second, third] of mesh.faces) {
    writer.triangle(first, second, third);
  }

  return writer.finish();
}

export function torus(radius: number, thickness: number, segments: number, sides: number): Shape {
  const writer = new ShapeWriter();
  const rings: number[][] = [];

  for (let segment = 0; segment < segments; segment += 1) {
    const angle = (segment / segments) * FULL_TURN;
    const ring: number[] = [];

    const outward = new Vector3(Math.cos(angle), 0, Math.sin(angle));

    const center = outward.clone().multiplyScalar(radius);

    for (let side = 0; side < sides; side += 1) {
      const sideAngle = (side / sides) * FULL_TURN;

      const normal = outward
        .clone()
        .multiplyScalar(Math.cos(sideAngle))
        .add(new Vector3(0, Math.sin(sideAngle), 0));

      ring.push(
        writer.vertex(
          center.clone().add(normal.clone().multiplyScalar(thickness)),
          normal,
          segment / segments,
          side / sides
        )
      );
    }

    rings.push(ring);
  }

  for (let segment = 0; segment < segments; segment += 1) {
    const current = rings[segment];
    const next = rings[(segment + 1) % segments];

    for (let side = 0; side < sides; side += 1) {
      const nextSide = (side + 1) % sides;

      writer.triangle(current[side], current[nextSide], next[side]);
      writer.triangle(next[side], current[nextSide], next[nextSide]);
    }
  }

  return writer.finish();
}

export function card(width: number, height: number): Shape {
  const writer = new ShapeWriter();
  const halfWidth = width / 2;

  for (const facing of [1, -1]) {
    const normal = new Vector3(0, 0, facing);

    const corners = [
      writer.vertex(new Vector3(-halfWidth * facing, 0, 0), normal, 0, 0),
      writer.vertex(new Vector3(halfWidth * facing, 0, 0), normal, 0, 1),
      writer.vertex(new Vector3(halfWidth * facing, height, 0), normal, 1, 1),
      writer.vertex(new Vector3(-halfWidth * facing, height, 0), normal, 1, 0),
    ];

    writer.triangle(corners[0], corners[1], corners[2]);
    writer.triangle(corners[0], corners[2], corners[3]);
  }

  return writer.finish();
}

export function disc(radius: number, segments: number): Shape {
  const writer = new ShapeWriter();
  const normal = new Vector3(0, 1, 0);
  const ring: number[] = [];

  const center = writer.vertex(new Vector3(0, 0, 0), normal, 0, 0);

  for (let segment = 0; segment < segments; segment += 1) {
    const angle = (segment / segments) * FULL_TURN;

    ring.push(
      writer.vertex(new Vector3(Math.cos(angle) * radius, 0, Math.sin(angle) * radius), normal, 1, segment / segments)
    );
  }

  capRing(writer, center, ring, true);

  return writer.finish();
}

export function blob(options: BlobOptions): Shape {
  const { detail = 1, frequency = 1.4, noise, offset = [0, 0, 0], radius, roughness = 0.22 } = options;

  return displaceShape(
    icosphere(radius, detail),
    (vertex) => {
      const sampleX = (vertex.x / radius) * frequency + offset[0];
      const sampleY = (vertex.y / radius) * frequency + offset[1];
      const sampleZ = (vertex.z / radius) * frequency + offset[2];

      return radius * roughness * noise.fractal(sampleX, sampleY, sampleZ, { octaves: 2 });
    },
    0.45
  );
}

export function lengthwiseLoft(sections: readonly BodySection[], segments: number): Shape {
  const loftSections = sections.map(({ centerX = 0, centerY, halfHeight, halfWidth, z }) => {
    return {
      centerX,
      centerZ: -centerY,
      radiusX: halfWidth,
      radiusZ: halfHeight,
      y: z,
    };
  });

  return transformShape(loft(loftSections, segments), LENGTHWISE);
}

class IcosphereMesh {
  readonly faces: [number, number, number][];
  readonly points: Vector3[];
  readonly #midpoints = new Map<number, number>();

  constructor() {
    this.points = ICOSAHEDRON_VERTICES.map(([x, y, z]) => {
      return new Vector3(x, y, z).normalize();
    });
    this.faces = ICOSAHEDRON_FACES.map(([first, second, third]) => {
      return [first, second, third];
    });
  }

  subdivide(): void {
    const faces = this.faces.splice(0);

    this.#midpoints.clear();

    for (const [first, second, third] of faces) {
      const firstMiddle = this.#midpoint(first, second);
      const secondMiddle = this.#midpoint(second, third);
      const thirdMiddle = this.#midpoint(third, first);

      this.faces.push(
        [first, firstMiddle, thirdMiddle],
        [second, secondMiddle, firstMiddle],
        [third, thirdMiddle, secondMiddle],
        [firstMiddle, secondMiddle, thirdMiddle]
      );
    }
  }

  #midpoint(first: number, second: number): number {
    const key = Math.min(first, second) * 1_000_003 + Math.max(first, second);

    const known = this.#midpoints.get(key);

    if (known !== undefined) {
      return known;
    }

    const point = this.points[first].clone().add(this.points[second]).normalize();

    this.points.push(point);
    this.#midpoints.set(key, this.points.length - 1);

    return this.points.length - 1;
  }
}
