import { attribute, length, uniform, vec2 } from "three/tsl";
import {
  Float32BufferAttribute,
  InstancedBufferGeometry,
  type Material,
  type Node,
  type PerspectiveCamera,
  Uint16BufferAttribute,
  Vector3,
} from "three/webgpu";
import { InstanceBatch } from "../instancing.ts";

export const BILLBOARD_FIELDS = [
  { name: "billboardPlacement", size: 4 },
  { name: "billboardLook", size: 4 },
] as const;

const CORNER_ATTRIBUTE = "billboardCorner";

interface BillboardNodes {
  readonly corner: Node<"vec2">;
  readonly look: Node<"vec4">;
  readonly placement: Node<"vec4">;
}

export function billboardNodes(): BillboardNodes {
  return {
    corner: attribute(CORNER_ATTRIBUTE, "vec2"),
    look: attribute("billboardLook", "vec4"),
    placement: attribute("billboardPlacement", "vec4"),
  };
}

export function facingBillboard(axes: CameraAxes, center: Node<"vec3">, corner: Node<"vec2">, size: Node<"float">) {
  return center.add(axes.right.mul(corner.x.mul(size))).add(axes.up.mul(corner.y.sub(0.5).mul(size)));
}

export function distanceFromBillboardCenter(corner: Node<"vec2">): Node<"float"> {
  return length(vec2(corner.x, corner.y.sub(0.5)));
}

export function createQuadGeometry(sections = 1): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  const corners: number[] = [];
  const indices: number[] = [];

  for (let section = 0; section <= sections; section += 1) {
    const along = section / sections - 0.5;
    const start = section * 2;
    corners.push(along, 0, along, 1);

    if (section < sections) {
      indices.push(start, start + 2, start + 1, start + 2, start + 3, start + 1);
    }
  }

  geometry.setAttribute("position", new Float32BufferAttribute(new Float32Array((corners.length / 2) * 3), 3));
  geometry.setAttribute(CORNER_ATTRIBUTE, new Float32BufferAttribute(corners, 2));
  geometry.setIndex(new Uint16BufferAttribute(indices, 1));

  geometry.instanceCount = 0;

  return geometry;
}

export function createBillboardBatch(material: Material, renderOrder: number): InstanceBatch {
  const batch = new InstanceBatch(createQuadGeometry(), material, BILLBOARD_FIELDS, 256);

  batch.mesh.renderOrder = renderOrder;

  return batch;
}

export class CameraAxes {
  readonly right = uniform(new Vector3(1, 0, 0));
  readonly up = uniform(new Vector3(0, 1, 0));

  update(camera: PerspectiveCamera): void {
    const { elements } = camera.matrixWorld;

    this.right.value.set(elements[0], elements[1], elements[2]).normalize();
    this.up.value.set(elements[4], elements[5], elements[6]).normalize();
  }
}
