/* Procedural miniature of an Indian four-way junction. Units are metres.
   Local +Z is forward from the north approach. Each quarter is rotated clockwise. */
(function (root) {
  "use strict";
  const T = root.THREE;
  if (!T) return;
  const PI = Math.PI,
    quarter = PI / 2,
    TAU = PI * 2;
  const ivory = 0xfff8df,
    ink = 0x212936,
    steel = 0x636d78,
    glass = 0x354e60;
  const cube = new T.BoxGeometry(),
    drum = new T.CylinderGeometry(1, 1, 1, 12),
    orb = new T.IcosahedronGeometry(1, 1),
    rock = new T.IcosahedronGeometry(1, 0),
    plane = new T.PlaneGeometry();
  const solid = new T.MeshLambertMaterial(),
    colored = new T.MeshLambertMaterial({ vertexColors: true });
  const colors = new Map();
  function color(c) {
    if (!colors.has(c)) colors.set(c, new T.Color(c));
    return colors.get(c);
  }
  function group(parent, x = 0, y = 0, z = 0, yaw = 0) {
    const o = new T.Group();
    o.position.set(x, y, z);
    o.rotation.y = yaw;
    parent?.add(o);
    return o;
  }
  function primitive(g, shape, c, x, y, z, w, h, l, rx = 0, ry = 0, rz = 0) {
    const part = new T.Object3D();
    part.userData = { shape, c };
    part.position.set(x, y, z);
    part.scale.set(w, h, l);
    part.rotation.set(rx, ry, rz);
    g.add(part);
    return part;
  }
  function box(g, c, ...p) {
    return primitive(g, cube, c, ...p);
  }
  function round(g, c, x, y, z, r, h, rx = 0, rz = 0) {
    return primitive(g, drum, c, x, y, z, r, h, r, rx, 0, rz);
  }
  function ball(g, c, ...p) {
    return primitive(g, orb, c, ...p);
  }
  function rod(g, c, r, a, b) {
    const start = new T.Vector3(...a),
      end = new T.Vector3(...b),
      axis = end.clone().sub(start);
    const mid = start.lerp(end, 0.5);
    const o = round(g, c, mid.x, mid.y, mid.z, r, axis.length());
    o.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), axis.normalize());
  }
  function ready(mesh, cast = true) {
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    return mesh;
  }
  // Batch thousands of static details into a few draw calls.
  function bakeCity(model, scene) {
    const sets = new Map();
    model.updateMatrixWorld(true);
    model.traverse((o) => {
      const { shape } = o.userData;
      if (!shape) return;
      if (!sets.has(shape)) sets.set(shape, []);
      sets.get(shape).push(o);
    });
    for (const [shape, items] of sets) {
      const mesh = ready(new T.InstancedMesh(shape, solid, items.length));
      items.forEach((o, i) => {
        mesh.setMatrixAt(i, o.matrixWorld);
        mesh.setColorAt(i, color(o.userData.c));
      });
      scene.add(mesh);
    }
  }
  // Merge each reusable vehicle or pedestrian into one geometry in its local frame.
  function bakeModel(model) {
    let pos = [],
      norm = [],
      tint = [],
      indices = [];
    const p = new T.Vector3(),
      n = new T.Vector3(),
      normal = new T.Matrix3();
    model.updateMatrixWorld(true);
    model.traverse((o) => {
      const { shape, c } = o.userData;
      if (!shape) return;
      const base = pos.length / 3,
        attrs = shape.attributes,
        col = color(c);
      normal.getNormalMatrix(o.matrixWorld);
      for (let i = 0; i < attrs.position.count; i++) {
        p.fromBufferAttribute(attrs.position, i).applyMatrix4(o.matrixWorld);
        n.fromBufferAttribute(attrs.normal, i).applyNormalMatrix(normal);
        pos.push(p.x, p.y, p.z);
        norm.push(n.x, n.y, n.z);
        tint.push(col.r, col.g, col.b);
      }
      for (let i = 0; i < (shape.index?.count ?? attrs.position.count); i++)
        indices.push(base + (shape.index ? shape.index.getX(i) : i));
    });
    const geo = new T.BufferGeometry();
    geo.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    geo.setAttribute("normal", new T.Float32BufferAttribute(norm, 3));
    geo.setAttribute("color", new T.Float32BufferAttribute(tint, 3));
    geo.setIndex(indices);
    return geo;
  }
  function texture(w, h, paint) {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    paint(canvas.getContext("2d"), w, h);
    const t = new T.CanvasTexture(canvas);
    t.colorSpace = T.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }
  function panel(g, material, x, y, z, w, h, flat = false) {
    const mesh = new T.Mesh(plane, material);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, 1);
    if (flat) mesh.rotation.x = -quarter;
    mesh.receiveShadow = true;
    g.add(mesh);
    return mesh;
  }
  function lamp(g, c, x, y, z, r) {
    const m = new T.Mesh(orb, new T.MeshBasicMaterial({ color: c }));
    m.position.set(x, y, z);
    m.scale.setScalar(r);
    g.add(m);
    return m;
  }
  function rng(seed) {
    return () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }
  const random = rng(9123),
    pick = (list) => list[Math.floor(random() * list.length)];
  const contact = new T.MeshBasicMaterial({
    map: texture(64, 64, (ctx, w, h) => {
      const gradient = ctx.createRadialGradient(32, 32, 4, 32, 32, 32);
      gradient.addColorStop(0, "rgba(32,20,14,.59)");
      gradient.addColorStop(0.58, "rgba(22,18,22,.30)");
      gradient.addColorStop(1, "rgba(18,19,21,0)");
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, w, h);
    }),
    transparent: true,
    depthWrite: false,
  });
  function sign(scene, g, words, shade, x, y, z, w, h) {
    const mat = new T.MeshLambertMaterial({
      map: texture(512, 112, (ctx, W, H) => {
        ctx.fillStyle = shade;
        ctx.fillRect(0, 0, W, H);
        ctx.strokeStyle = "#ffffff9a";
        ctx.lineWidth = 3;
        ctx.strokeRect(6, 6, W - 12, H - 12);
        ctx.fillStyle = "#fff9e4";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = 'bold 64px "Nirmala UI", Arial, sans-serif';
        ctx.fillText(words, W / 2, H / 2, 472);
      }),
    });
    const object = panel(scene, mat, 0, 0, 0, w, h);
    g.updateWorldMatrix(true, false);
    object.position.copy(g.localToWorld(new T.Vector3(x, y, z)));
    g.getWorldQuaternion(object.quaternion);
  }
  // Storefront boards on the two corner buildings, facing the main road.
  function storefront(scene, city, x, y, z, width, text, fill, roof) {
    const support = group(city, x, y, z);
    if (roof)
      for (const r of [-1, 1]) {
        box(support, ink, r * width * 0.38, -1.11, -0.3, 0.12, 2.4, 0.12);
        rod(support, steel, 0.06, [r * width * 0.38, -2.12, -2.5], [r * width * 0.38, 0.4, -0.25]);
      }
    box(support, ivory, 0, 0, -0.22, width + 0.24, 2.46, 0.32);
    sign(scene, support, text, fill, 0, 0, 0, width, 2.24);
  }
  function flagpole(scene, city, x, z) {
    round(city, 0xe7e4d5, x, 4.02, z, 0.061, 7.8);
    round(city, steel, x, 0.39, z, 0.21, 0.55);
    ball(city, 0xd6a83e, x, 7.97, z, 0.115, 0.115, 0.115);
    const cloth = texture(300, 200, (ctx) => {
      ["#ff9933", "#fff", "#138808"].forEach((c, i) => {
        ctx.fillStyle = c;
        ctx.fillRect(0, (200 * i) / 3, 300, 67);
      });
      ctx.strokeStyle = "#000080";
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(150, 100, 30, 0, TAU);
      ctx.stroke();
      for (let i = 0; i < 24; i++) {
        ctx.beginPath();
        ctx.moveTo(150, 100);
        ctx.lineTo(150 + 30 * Math.cos((i * PI) / 12), 100 + 30 * Math.sin((i * PI) / 12));
        ctx.stroke();
      }
    });
    const shape = new T.PlaneGeometry(3, 2, 16, 4);
    const attr = shape.attributes.position;
    for (let i = 0; i < attr.count; i++) {
      const t = attr.getX(i) + 1.5;
      attr.setXYZ(i, t, attr.getY(i) - 0.055 * t, Math.sin(3 * t) * 0.16);
    }
    shape.computeVertexNormals();
    const flag = new T.Mesh(shape, new T.MeshLambertMaterial({ map: cloth, side: T.DoubleSide }));
    flag.position.set(x, 6.85, z);
    flag.rotation.y = 0.4;
    scene.add(ready(flag));
  }
  const J = Junction;
  function roads(scene, city) {
    const map = new T.CanvasTexture(J.ground());
    map.colorSpace = T.SRGBColorSpace;
    map.anisotropy = 4;
    panel(scene, new T.MeshLambertMaterial({ map }), 0, 0, 0, J.span, J.span, true);
    for (let d = 0; d < 4; d++) {
      const w = J.width(d);
      const local = (s, lateral) => {
        const p = J.point(d, s, lateral);
        return group(city, p.x, 0, p.z, p.yaw);
      };
      // Painted concrete dividers, reflective markers and clipped hedges.
      if (!(d % 2))
        for (let k = 0; k < 60; k++) {
          const median = local(14.92 + k * 1.2, 0);
          box(median, 0x7f9550, 0, 0.13, 0, 1.58, 0.26, 1.23);
          for (const side of [-1, 1])
            box(median, k % 2 ? 0x313334 : 0xffc434, side * 0.82, 0.15, 0, 0.31, 0.3, 1.205);
          if (k % 2 === 0 && k > 1) {
            ball(median, pick([0x518533, 0x74a442, 0x629140]), 0, 0.53, 0, 0.62, 0.55, 1.04);
            if (k % 6 === 2) ball(median, 0xf48637, -0.21, 0.94, 0.11, 0.24, 0.23, 0.32);
          }
          if (k % 6 === 0)
            for (const side of [-1, 1]) box(median, ivory, 0.8 * side, 0.32, 0, 0.12, 0.1, 0.2);
        }
      for (const side of [-1, 1])
        for (let k = 0; k < 60; k++) {
          const s = 12.6 + k * 1.22;
          if ((d === 2 && side === 1 && s > 28 && s < 44) || (d === 3 && side === -1 && s > 37)) continue;
          const curb = local(s, w * side);
          box(curb, k % 2 ? 0x3a3937 : 0xf6efdc, 0, 0.112, 0, 0.3, 0.225, 1.25);
        }
      const pole = local(J.stop - 0.12, w + 0.43);
      round(pole, steel, 0, 2.6, 0, 0.125, 5.2);
      round(pole, ink, 0, 0.63, 0, 0.25, 1.15);
      rod(pole, steel, 0.125, [0, 5.15, 0], [-2.7, 5.15, 0]);
      box(pole, 0xfcc22d, -2.42, 4.52, 0, 1.12, 2.48, 0.32);
      box(pole, ink, -2.42, 4.52, -0.14, 0.96, 2.36, 0.48);
      for (let i = 0; i < 3; i++) box(pole, ink, -2.42, 5.59 - i * 0.71, -0.54, 0.89, 0.09, 0.54);
      const mast = local(16.4, -w - 0.46);
      round(mast, steel, 0, 2.6, 0, 0.085, 5.2);
      box(mast, ink, 0, 4.25, 0, 0.88, 2.29, 0.39);
      for (const s of [23, 46, 69]) {
        const lamp = local(s, d % 2 ? w + 0.76 : 0);
        round(lamp, steel, 0, 4.24, 0, 0.092, 8.48);
        round(lamp, ink, 0, 0.9, 0, 0.16, 1.6);
        for (const side of d % 2 ? [-1] : [-1, 1]) {
          rod(lamp, steel, 0.083, [0, 8.21, 0], [side * 2, 8.81, 0]);
          box(lamp, 0x424d56, side * 2.37, 8.8, 0, 1.04, 0.17, 0.49);
          box(lamp, 0xfff6db, side * 2.37, 8.71, 0, 0.92, 0.06, 0.42);
        }
      }
    }
  }
  function tree(g, x, z, size = 1, blooms = false) {
    const base = group(g, x, 0.2, z);
    base.scale.setScalar(size);
    round(base, 0x785642, 0, 1.7, 0, 0.22, 3.4);
    const leaves = pick([
      [0x437447, 0x59964b, 0x75ac59],
      [0x386e46, 0x4f8850, 0x6da453],
      [0x477835, 0x73a047, 0x97ba5c],
    ]);
    for (let i = 0; i < 8; i++) {
      const a = i * 2.4,
        h = 3.5 + random() * 1.25,
        r = i === 7 ? 0.2 : 1.35 + random() * 0.35;
      const p = Math.cos(a) * r,
        q = Math.sin(a) * r;
      rod(base, 0x715242, 0.1, [0, 1.9, 0], [p, h, q]);
      ball(base, leaves[i % 3], p, h, q, 1.45, 1.18 + random() * 0.64, 1.45);
      if (blooms && i % 2) ball(base, 0xe96c39, p, h + 0.95, q, 1.06, 0.66, 1.12);
      else primitive(base, rock, leaves[2], p + 0.5, h + 1, q - 0.25, 0.92, 0.91, 0.97);
    }
    ball(base, leaves[1], 0, 5.35, 0, 1.85, 1.4, 1.82);
  }
  function palm(g, x, z, h) {
    const a = group(g, x, 0.2, z);
    const lean = random() * 0.85;
    rod(a, 0x8b6848, 0.178, [0, 0, 0], [lean, h, 0]);
    for (let i = 1; i < h; i++) round(a, 0xac8765, (lean * i) / h, i, 0, 0.19, 0.071);
    for (let i = 0; i < 12; i++) {
      const branch = group(a, lean, h, 0, i * 2.4),
        rise = 0.6 + (i % 3) * 0.47;
      for (let k = 0; k < 6; k++) {
        const at = (t) => [t * 0.6, rise * Math.sin((t * PI) / 6) + ((0.65 - (i % 3) * 0.43) * t) / 4, 0];
        const p = at(k),
          q = at(k + 1),
          angle = Math.atan2(q[1] - p[1], 0.6);
        rod(branch, 0x477544, 0.052, p, q);
        for (const side of [-1, 1]) {
          const w = 0.24 + 0.52 * Math.sin(((k + 0.25) * PI) / 6);
          primitive(
            branch,
            rock,
            [0x629435, 0x417d3d, 0x699e46][i % 3],
            p[0] + 0.31,
            p[1] - 0.14,
            p[2] + side * w * 0.48,
            0.67,
            0.085,
            w * 0.81,
            side * 0.38,
            side * -0.23,
            angle,
          );
        }
      }
    }
  }
  const signs = [
    ["శ్రీ సాయి మెడికల్స్", "#087d6f"],
    ["UDUPI TIFFINS", "#b03d22"],
    ["చాయ్ పాయింట్", "#b34e14"],
    ["CITY MOBILES", "#195795"],
    ["శ్రీ బాలాజీ స్టోర్స్", "#8c294d"],
    ["COASTAL BAKERY", "#1d7668"],
    ["శ్రీ లక్ష్మి టిఫిన్స్", "#9a3a26"],
    ["FRESH MART", "#34833c"],
  ];
  function building(scene, parent, x, z, yaw, w, depth, floors, tone, index) {
    const g = group(parent, x, 0.15, z, yaw),
      h = 3.65 + (floors - 1) * 3.17;
    const trim = pick([0xfff5da, 0xe7eae0, 0xfef6eb]),
      wall = 0xd3c8b2;
    box(g, tone, 0, h / 2, -depth / 2, w, h, depth);
    box(g, wall, 0, 0.22, -depth / 2, w + 0.26, 0.44, depth + 0.25);
    for (const s of [-1, 1]) {
      box(g, trim, s * (w / 2 - 0.16), h / 2, 0.02, 0.31, h, 0.19);
      box(g, trim, s * (w / 2 - 0.07), h + 0.46, -depth / 2, 0.2, 0.88, depth);
    }

    for (const offset of [0, -depth]) box(g, trim, 0, h + 0.45, offset, w, 0.84, 0.2);
    // Glass storefronts, painted signs and corrugated awnings.
    const bays = Math.max(2, Math.floor(w / 4.6));
    for (let i = 0; i < bays; i++) {
      const width = w / bays - 0.35,
        px = -w / 2 + ((i + 0.5) * w) / bays;
      box(g, 0x263540, px, 1.48, 0.03, width, 2.57, 0.08);
      for (let j = -1; j <= 1; j++)
        box(g, 0x456374, px + j * width * 0.316, 1.47, 0.09, width * 0.297, 2.27, 0.09);
      box(g, trim, px - width / 2, 1.54, 0.11, 0.24, 3.06, 0.29);
    }
    box(g, 0xafa496, 0, 0.18, 0.45, w, 0.24, 1);
    const [name, paint] = signs[index % signs.length];
    sign(scene, g, name, paint, 0, 2.96, 0.22, w - 0.52, 1.27);
    for (let i = 0; i < 14; i++)
      box(
        g,
        i % 2 ? 0xfbf3d1 : parseInt(paint.slice(1), 16),
        -w / 2 + ((i + 0.5) * w) / 14,
        2.36,
        0.71,
        w / 14,
        0.08,
        1.35,
        0.21,
      );
    for (let floor = 1; floor < floors; floor++) {
      const y = 3.65 + (floor - 1) * 3.17;
      box(g, trim, 0, y, -depth / 2, w + 0.44, 0.22, depth + 0.46);
      for (let i = 0; i < bays; i++) {
        const px = -w / 2 + ((i + 0.5) * w) / bays;
        box(g, 0xeee3d5, px, y + 1.49, 0.1, 2.55, 1.99, 0.18);
        box(g, glass, px, y + 1.49, 0.23, 2.3, 1.79, 0.1);
        box(g, 0x7795a1, px + 0.59, y + 1.48, 0.29, 0.99, 1.68, 0.04);
        box(g, trim, px, y + 1.47, 0.32, 0.1, 1.8, 0.05);
        if (i === 0 || floors >= 3) {
          box(g, trim, px, y + 0.14, 0.76, 3.35, 0.22, 1.56);
          for (let r = 0; r < 3; r++) box(g, steel, px, y + 0.5 + r * 0.34, 1.48, 3.29, 0.065, 0.066);
          for (const side of [-1, 1]) box(g, steel, px + side * 1.6, y + 0.68, 1.48, 0.077, 1, 0.08);
          if (random() > 0.5) {
            round(g, 0xa95737, px - 1.1, y + 0.5, 1, 0.28, 0.52);
            ball(g, 0x437e3d, px - 1.1, y + 1.1, 1, 0.44, 0.56, 0.39);
          }
        }
      }
    }
    for (let side of [-1, 1]) {
      const face = group(g, (side * w) / 2, 0, -depth / 2, side * quarter);
      for (let i = 0; i < floors; i++)
        for (const p of [-depth * 0.24, depth * 0.23]) {
          box(face, trim, p, 1.77 + i * 3.2, 0.06, 2.13, 1.67, 0.2);
          box(face, glass, p, 1.77 + i * 3.2, 0.18, 1.88, 1.46, 0.1);
          box(face, trim, p, 1.77 + i * 3.2, 0.26, 0.08, 1.5, 0.07);
          box(face, trim, p, 2.69 + i * 3.2, 0.33, 2.46, 0.12, 0.68);
        }
    }
    box(g, trim, 0, h, -depth / 2, w + 0.53, 0.27, depth + 0.55);
    box(g, 0xd8d1c5, 0, h + 0.158, -depth / 2, w - 0.37, 0.052, depth - 0.37);
    // Terrace stairwell, ribbed water tank and solar array.
    box(g, tone, -w * 0.26, h + 1.16, -depth * 0.7, 3.45, 2.2, 3.15);
    box(g, trim, -w * 0.26, h + 2.32, -depth * 0.7, 3.84, 0.19, 3.54);
    box(g, ink, -w * 0.26, h + 1.08, -depth * 0.7 + 1.62, 1, 1.88, 0.1);
    const tank = pick([0x202a30, 0x36414b, 0x30556f]);
    round(g, tank, w * 0.24, h + 1.18, -depth * 0.71, 1.06, 2.13);
    for (let i = 0; i < 5; i++) round(g, 0x404a53, w * 0.24, h + 0.49 + i * 0.36, -depth * 0.71, 1.1, 0.09);
    round(g, ink, w * 0.24, h + 2.29, -depth * 0.71, 0.54, 0.16);
    if (index % 2)
      for (let i = 0; i < 3; i++) {
        const panelX = -1.65 + i * 1.65;
        box(g, steel, panelX, h + 0.78, -depth * 0.3, 1.61, 0.14, 2.83, 0.24);
        box(g, 0x29496a, panelX, h + 0.88, -depth * 0.3, 1.46, 0.1, 2.67, 0.24);
      }
  }

  // Vehicles are built once in local coordinates with the front pointing along +Z.
  const paintwork = [0xfff6e8, 0xd74c34, 0x4093cb, 0xfffcf3, 0xb3bdc1, 0xe7b345, 0x465573, 0x6eada3];
  function wheels(g, x, z, r = 0.34) {
    for (const side of [-1, 1]) {
      round(g, 0x171d26, side * x, r, z, r, 0.28, 0, quarter);
      round(g, 0xa6aeb5, side * (x + 0.15), r, z, r * 0.58, 0.032, 0, quarter);
      round(g, 0x464d56, side * (x + 0.172), r, z, r * 0.24, 0.034, 0, quarter);
    }
  }
  function person(g, x, y, z, shirt, legs = true) {
    const p = group(g, x, y, z);
    if (legs) for (const s of [-1, 1]) box(p, ink, 0.125 * s, 0.39, 0, 0.19, 0.78, 0.25);
    round(p, shirt, 0, 1, 0, 0.265, 0.69);
    for (const s of [-1, 1]) round(p, shirt, s * 0.27, 1.04, 0, 0.104, 0.55, 0, s * 0.18);
    ball(p, 0x9f6241, 0, 1.52, 0, 0.21, 0.24, 0.21);
    ball(p, 0x31262b, 0, 1.655, -0.03, 0.215, 0.134, 0.21);
    return p;
  }
  function vehicle(kind, hue = 0) {
    const g = group(),
      paint = paintwork[hue],
      white = 0xfffcf1;
    if (kind === 1 || kind === 5) {
      const bike = kind === 5;
      for (let z of [-0.68, 0.68]) {
        round(g, ink, 0, 0.31, z, 0.31, bike ? 0.075 : 0.18, 0, quarter);
        round(g, steel, 0, 0.31, z, 0.2, bike ? 0.085 : 0.19, 0, quarter);
      }
      box(g, bike ? 0xe95e35 : paint, 0, 0.62, 0, 0.32, 0.35, 1.38);
      box(g, ink, 0, 0.83, -0.28, 0.42, 0.13, 0.82);
      rod(g, steel, 0.054, [0, 0.3, 0.68], [0, 1.13, 0.43]);
      box(g, ink, 0, 1.13, 0.42, 0.76, 0.081, 0.074);
      box(g, ivory, 0, 0.94, 0.68, 0.29, 0.22, 0.11);
      const rider = person(g, 0, 0.19, -0.14, paintwork[(hue + 2) % 8], false);
      for (const s of [-1, 1]) {
        rod(g, ink, 0.13, [s * 0.17, 0.94, -0.17], [s * 0.27, 0.5, 0.08]);
        rod(g, 0x9b6749, 0.081, [s * 0.29, 1.31, -0.1], [s * 0.32, 1.13, 0.45]);
      }
      if (!bike) ball(rider, ink, 0, 1.59, 0, 0.265, 0.236, 0.253);
    } else if (kind === 2) {
      wheels(g, 0.62, -0.81, 0.255);
      round(g, ink, 0, 0.28, 1.06, 0.28, 0.17, 0, quarter);
      box(g, 0xf5a507, 0, 0.59, 0, 1.43, 0.62, 2.33);
      box(g, ink, 0, 1.14, -0.63, 1.43, 0.83, 1.08);
      box(g, 0xffc10c, 0, 0.98, 0.86, 1.32, 1.01, 0.58);
      box(g, glass, 0, 1.34, 1.16, 1.25, 0.69, 0.11, 0.16);
      box(g, ink, 0, 1.78, -0.06, 1.57, 0.23, 2.49);
      box(g, 0xfebd17, 0, 1.69, 1.13, 1.43, 0.13, 0.17);
      box(g, 0xd9e4db, 0, 1.24, -1.2, 0.9, 0.42, 0.07);
      box(g, ivory, 0, 0.86, 1.23, 0.37, 0.25, 0.12);
      for (const s of [-1, 1]) box(g, ink, s * 0.66, 1.3, 0.24, 0.06, 0.88, 0.065);
    } else if ([3, 4, 7].includes(kind)) {
      const bus = kind === 3,
        fire = kind === 7,
        l = bus ? 8.2 : 6.55,
        body = fire ? 0xd73e32 : bus ? 0xf6e2be : 0xe98537;
      box(g, ink, 0, 0.62, 0, 2.25, 0.41, l - 0.17);
      wheels(g, 1.11, -l * 0.32, 0.49);
      wheels(g, 1.11, l * 0.32, 0.49);
      box(g, body, 0, 1.67, 0, 2.36, 2.03, l);
      box(g, glass, 0, 2.01, l / 2, 2.23, 1.13, 0.11);
      box(g, ink, 0, 1.1, l / 2, 1.13, 0.32, 0.12);
      for (const s of [-1, 1]) {
        box(g, ivory, s * 0.89, 1.07, l / 2, 0.44, 0.27, 0.16);
        box(g, bus ? 0xc53932 : ivory, s * 1.19, 1.25, 0, 0.035, 0.32, l);
        for (let i = 0; i < (bus ? 8 : 1); i++)
          box(g, glass, s * 1.19, 2.09, l / 2 - 0.61 - i, 0.049, 0.99, 0.88);
      }
      if (!bus) {
        box(g, fire ? 0xaab4b4 : 0x9a5935, 0, 2, -0.91, 2.42, 1.63, l - 1.79);
        for (let i = 0; i < 9; i++)
          box(g, fire ? white : 0xbf7e48, 0, 2.85, -l / 2 + 0.28 + i * 0.51, 2.32, 0.07, 0.09);
      } else {
        box(g, white, 0, 2.74, 0, 2.4, 0.15, l);
        for (const z of [-2, 1.8]) box(g, 0xb5bcb9, 0, 2.9, z, 1.21, 0.19, 1.05);
        box(g, 0xc03628, 0, 1.16, -l / 2, 2.38, 0.82, 0.054);
        box(g, glass, 0, 2.15, -l / 2, 2, 0.84, 0.05);
      }
      if (fire) for (let s of [-1, 1]) box(g, ink, s * 0.51, 2.92, -0.71, 0.08, 0.13, 5.25);
    } else {
      const van = kind === 6,
        service = kind >= 6;
      const base = service ? white : paint,
        l = van ? 4.96 : 4.2;
      wheels(g, 0.85, -l * 0.32);
      wheels(g, 0.85, l * 0.32);
      box(g, base, 0, 0.731, 0, 1.9, 0.788, l);
      box(g, ink, 0, 0.41, 0, 1.89, 0.16, l + 0.06);
      box(g, glass, 0, 1.34, -0.18, 1.73, 0.58, 2.49);
      box(g, glass, 0, 1.33, 1.17, 1.69, 0.7, 0.17, -0.7);
      box(g, glass, 0, 1.34, -1.53, 1.68, 0.59, 0.18, 0.63);
      box(g, base, 0, 1.67, -0.19, 1.75, 0.14, 2.46);
      if (van) {
        box(g, white, 0, 1.66, -0.78, 1.94, 1.21, 3.42);
        box(g, white, 0, 1.42, 0.29, 1.81, 0.41, 2.74);
        box(g, glass, 0, 1.54, 1.74, 1.78, 0.94, 0.11, -0.35);
        box(g, white, 0, 2.07, 0.7, 1.92, 0.15, 1.92);
        box(g, 0xdd1d37, 0, 2.29, -0.72, 1.25, 0.035, 0.35);
        box(g, 0xdd1d37, 0, 2.3, -0.72, 0.35, 0.035, 1.25);
      }
      for (const s of [-1, 1]) {
        box(g, base, s * 0.864, 1.39, -0.13, 0.086, 0.65, 0.11);
        box(g, ink, s * 1.008, 1.21, 0.99, 0.22, 0.146, 0.21);
        box(g, 0xfff7c4, s * 0.663, 0.895, l / 2, 0.477, 0.247, 0.087);
        box(g, 0xe53d30, s * 0.7, 0.873, -l / 2, 0.41, 0.252, 0.09);
        if (service) box(g, van ? 0xed342c : 0x2b529e, s * 0.973, 1.018, 0, 0.064, 0.221, l);
      }
      box(g, ink, 0, 0.838, l / 2, 0.74, 0.18, 0.076);
      box(g, 0xffdf80, 0, 0.578, -l / 2, 0.55, 0.17, 0.089);
    }
    if (kind >= 6) {
      const y = kind === 7 ? 2.87 : kind === 6 ? 2.25 : 1.84;
      const z = kind === 7 ? 2.6 : kind === 6 ? 1.22 : 0;
      box(g, 0xff4041, -0.32, y, z, 0.63, 0.16, 0.26);
      box(g, 0x284fff, 0.32, y, z, 0.63, 0.16, 0.26);
    }
    return bakeModel(g);
  }
  function stall(g, x, z, shade) {
    const a = group(g, x, 0.16, z);
    box(a, 0x47636c, 0, 0.79, 0, 2.3, 0.48, 1.26);
    for (const s of [-1, 1])
      for (const k of [-1, 1]) round(a, ink, 0.84 * s, 0.33, 0.53 * k, 0.32, 0.09, quarter);
    for (let i = 0; i < 5; i++)
      for (let j = 0; j < 3; j++)
        ball(a, [0xffac19, 0xcc432b, 0x85b443][j], (i - 2) * 0.38, 1.08, (j - 1) * 0.37, 0.22, 0.2, 0.21);
    round(a, steel, 0, 1.82, 0, 0.038, 2.44);
    for (let i = 0; i < 12; i++) {
      const sector = group(a, 0, 2.65, 0, (i * PI) / 6);
      primitive(sector, rock, i % 2 ? ivory : shade, 0.69, 0, 0, 1.06, 0.16, 0.5, 0, 0, -0.4);
    }
  }
  function district(scene, city) {
    const tones = [0xf9deb2, 0x97c4ce, 0xefab79, 0xa9cebb, 0xefe5d4, 0xecbb9d];
    // The retail block sits across Police Quarters Road from the wooded slopes.
    for (let i = 0; i < 5; i++) {
      const x = 18.8 + i * 13.5;
      const z = J.point(1, x, -11.8).z;
      building(scene, city, x, z, 0, 12.4, 11.5, [2, 3, 2, 4, 2][i], tones[i], i);
      building(scene, city, x, -29.7, 0, 11.8, 12, 2 + (i % 3), tones[(i + 2) % 6], i + 4);
      if (i % 2) palm(city, x + 4, z + 2, 6.8);
      else tree(city, x + 4, z + 1.1, 0.83);
      for (let p = 0; p < 3; p++)
        person(city, x - 3 + random() * 5, 0.03, z + 1.6 + random(), pick(paintwork));
    }
    storefront(scene, city, 18.7, 7.69, -13, 10.6, "శ్రీ సాయి మెడికల్స్", "#057366", false);
    stall(city, 14.4, -10.42, 0xea793f);
    for (let i = 0; i < 5; i++) {
      const x = -23 - i * 13;
      const z = 24.6 - i * 5.5;
      building(scene, city, x, z, Math.PI - 0.38, 11.9, 10.1, 1 + (i % 3), tones[(i + 1) % 6], i + 3);
      palm(city, x - 0.6, z - 3.2, 5.4 + i * 0.61);
      tree(city, x + 4.3, z - 2.4, 0.88, i % 2);
    }
    // Roadside bus stop and tea stand.
    const shelter = group(city, 11.36, 0, -22, -quarter);
    for (const x of [-3.4, 3.4]) for (const z of [-0.9, 0.9]) round(shelter, steel, x, 1.48, z, 0.079, 2.9);
    box(shelter, 0x287569, 0, 3.1, 0, 7.48, 0.19, 2.53);
    box(shelter, 0x586b74, 0, 0.7, 0, 6.49, 0.15, 0.69);
    for (const x of [-2.4, -1, 0.5, 2]) person(shelter, x, 0, 1.17, pick(paintwork));
    // Hills and tree clusters surround the junction while preserving sightlines.
    for (const [x, z, rx, rz, h] of [
      [-38, -41, 24, 16, 6],
      [-23, -52, 11, 20, 5],
      [44, 34, 28, 18, 6],
      [30, 47, 20, 19, 5],
      [-46, 53, 27, 19, 5],
    ]) {
      const hill = group(city, x, -1, z);
      primitive(hill, orb, 0x759053, 0, 0, 0, rx, h, rz);
      for (let i = 0; i < 55; i++) {
        const a = random() * Math.PI * 2,
          r = Math.sqrt(random());
        const xx = Math.cos(a) * r * rx,
          zz = Math.sin(a) * r * rz;
        const yy = h * Math.sqrt(1 - r * r);
        ball(
          hill,
          pick([0x285c45, 0x386b3d, 0x5d8535, 0x497637, 0x497d49]),
          xx,
          yy + 0.56,
          zz,
          2.6 + random() * 2,
          1.84 + random() * 2,
          2.6 + random() * 2,
        );
      }
    }
    for (let i = 0; i < 42; i++) {
      const x = -13 - random() * 53,
        z = J.point(3, -x, 0).z - 11 - random() * 23;
      tree(city, x, z, 0.91 + random() * 0.66, i % 9 === 0);
    }
    for (let i = 0; i < 32; i++) {
      const x = 13 + random() * 60,
        z = J.point(1, x, 0).z + 12 + random() * 25;
      tree(city, x, z, 0.72 + random() * 0.8, i % 11 === 0);
    }
    for (const [x, z, h] of [
      [-12, -17, 8.4],
      [-20, -10, 7],
      [-33, -16, 9],
      [-11.9, 20, 7],
      [15, 12, 7.6],
      [13, 22, 8],
      [26, 10, 7.6],
      [32, 13, 7],
      [-16, 13, 5.3],
    ])
      palm(city, x, z, h);
    for (let i = 0; i < 12; i++) {
      tree(city, 11.6 + random() * 3.8, 32 + i * 3.85, 1.05);
      tree(city, -11.9 - random() * 2, 44 + i * 3.6, 0.83);
    }
    flagpole(scene, city, 18, 16);
    // Small planted island between Mudasarlova Road and its service link.
    for (let i = 0; i < 13; i++) ball(city, 0x5b8d3c, -11.55, 0.57, 10 + i * 0.86, 0.68, 0.51, 0.94);
    for (const [x, z] of [
      [-24, -11.8],
      [33, 12.7],
    ]) {
      for (const r of [-1, 1]) round(city, steel, x + r * 3.3, 2.92, z, 0.115, 5.8);
      box(city, 0x204d3a, x, 5.91, z, 10.4, 2.4, 0.24);
      sign(
        scene,
        city,
        x < 0 ? "← Mudasarlova" : "Police Quarters →",
        "#116540",
        x,
        5.91,
        z + 0.15,
        10.31,
        2.35,
      );
    }
    for (let i = 0; i < 10; i++) {
      const s = J.point(1, 16 + random() * 24, 7.65);
      person(city, s.x, 0, s.z, pick(paintwork));
    }
  }
  class StreetView {
    constructor(canvas, wrapper) {
      this.canvas = canvas;
      this.wrapper = wrapper;
      this.scene = new T.Scene();
      this.renderer = new T.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false,
        powerPreference: "low-power",
      });
      const { scene, renderer } = this;
      renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.65));
      renderer.setClearColor(0xdfe8ef);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = T.PCFSoftShadowMap;
      const sky = new T.HemisphereLight(0xfffaff, 0xcfc6ba, 1.84);
      const sun = new T.DirectionalLight(0xffedcf, 2.36);
      sun.position.set(-35, 57, 24);
      sun.castShadow = true;
      Object.assign(sun.shadow.camera, { left: -55, right: 55, bottom: -55, top: 55, near: 1, far: 160 });
      sun.shadow.camera.updateProjectionMatrix();
      sun.shadow.mapSize.set(2048, 2048);
      sun.shadow.bias = -0.00016;
      sun.shadow.normalBias = 0.033;
      scene.add(sun, sky);
      this.camera = new T.OrthographicCamera(-44, 44, 24, -24, 0.1, 320);
      this.reset();
      const model = group();
      roads(scene, model);
      district(scene, model);
      bakeCity(model, scene);
      this.cars = new Map();
      this.geos = new Map();
      this.people = [];
      this.personGeo = bakeModel(person(group(), 0, 0, 0, 0xb32c75, false));
      // Transparent road overlays use the same paths as vehicles.
      const overlay = (size, res, draw) => {
        const map = texture(res, res, (c, w, h) => {
          c.translate(w / 2, h / 2);
          c.scale(w / size, h / size);
          draw(c);
        });
        const mesh = panel(
          scene,
          new T.MeshBasicMaterial({ map, transparent: true, depthWrite: false }),
          0,
          0.032,
          0,
          size,
          size,
          true,
        );
        mesh.visible = false;
        return mesh;
      };
      this.routes = new Map();
      this.showRoute = (movement) => {
        const key = movement && movement.d + movement.turn + Boolean(movement.rescue);
        if (this.routeKey === key) return;
        if (this.route) this.route.visible = false;
        this.routeKey = key;
        if (!movement) return;
        if (!this.routes.has(key)) {
          const mesh = overlay(36, 512, (c) => J.trace(c, movement.d, movement.turn, movement.rescue));
          mesh.position.y = 0.079;
          this.routes.set(key, mesh);
        }
        this.route = this.routes.get(key);
        this.route.visible = true;
      };
      this.arms = [];
      for (let d = 0; d < 4; d++) {
        const p = J.point(d, J.stop - 0.12, J.width(d) + 0.43);
        const g = group(scene, p.x, 0, p.z, p.yaw);
        const lane = overlay(156, 1024, (c) => {
          J.strip(c, d, J.lane(d), J.stop, 82, "#21dba844", 3.23);
          J.across(c, d, J.stop, d % 2 ? 0.29 : 1, J.width(d) - 0.32, "#43ffb4", 0.55);
        });
        const bulbs = [0xff1933, 0xffba12, 0x17fe88].map((color, i) =>
          lamp(g, color, -2.42, 5.24 - i * 0.71, -0.52, 0.32),
        );
        const far = J.point(d, 16.4, -J.width(d) - 0.46);
        const rear = group(scene, far.x, 0, far.z, far.yaw);
        const farBulbs = [0xff1933, 0xffba12, 0x17fe88].map((color, i) =>
          lamp(rear, color, 0, 4.93 - i * 0.68, 0.24, 0.3),
        );
        const barricade = group(g, -J.width(d) / 2 - 0.43, 0.05, -0.64);
        barricade.scale.x = J.width(d) / 5.12;
        for (let i = 0; i < 10; i++) {
          const s = new T.Mesh(cube, new T.MeshLambertMaterial({ color: i % 2 ? ivory : 0xf96717 }));
          s.scale.set(0.48, 0.74, 0.24);
          s.position.set((i - 4.5) * 0.48, 0.97, 0);
          barricade.add(ready(s));
        }
        for (const x of [-1.7, 1.7]) {
          const foot = new T.Mesh(cube, new T.MeshLambertMaterial({ color: ink }));
          foot.scale.set(0.23, 0.72, 0.65);
          foot.position.set(x, 0.36, 0);
          barricade.add(foot);
        }
        const label = document.createElement("span");
        label.className = "laneLabel";
        label.innerHTML = "<i></i>" + Traffic.directions[d] + "<b>0</b><small>" + J.names[d] + "</small>";
        wrapper.append(label);
        this.arms.push({ g, lane, bulbs, farBulbs, barricade, label });
      }
      this.controls();
    }
    reset() {
      this.yaw = 0.175;
      this.elevation = 0.95;
      this.zoom = 1;
    }
    controls() {
      const el = this.canvas;
      let drag = null;
      el.addEventListener("pointerdown", (e) => {
        if (!e.isPrimary) return;
        drag = { x: e.clientX, y: e.clientY, angle: this.yaw, tilt: this.elevation };
        el.setPointerCapture(e.pointerId);
      });
      el.addEventListener("pointermove", (e) => {
        if (!drag || !e.isPrimary) return;
        this.yaw = drag.angle - (e.clientX - drag.x) * 0.007;
        this.elevation = Math.max(0.65, Math.min(1.49, drag.tilt + (e.clientY - drag.y) * 0.006));
        this.redraw();
      });
      el.addEventListener("lostpointercapture", () => {
        drag = null;
      });
      el.addEventListener("pointercancel", () => {
        drag = null;
      });
      el.addEventListener("dblclick", () => {
        this.setZoom(this.zoom > 1 ? 1 : 1.45);
      });
      el.addEventListener("keydown", (e) => {
        if (e.key === "ArrowLeft") this.yaw -= PI / 12;
        else if (e.key === "ArrowRight") this.yaw += PI / 12;
        else if (e.key === "ArrowUp") this.elevation = Math.min(1.49, this.elevation + 0.1);
        else if (e.key === "ArrowDown") this.elevation = Math.max(0.65, this.elevation - 0.1);
        else if (e.key === "Home") this.reset();
        else if (e.key === "+" || e.key === "=") this.setZoom(this.zoom + 0.2);
        else if (e.key === "-") this.setZoom(this.zoom - 0.2);
        else return;
        e.preventDefault();
        this.redraw();
      });
    }
    setZoom(value) {
      this.zoom = Math.max(0.86, Math.min(1.6, value));
      this.redraw();
    }
    redraw() {
      if (this.net) this.draw(this.net, this.frac);
    }
    cameraSetup() {
      const w = this.canvas.clientWidth,
        h = this.canvas.clientHeight;
      if (w !== this.width || h !== this.height) {
        this.width = w;
        this.height = h;
        this.renderer.setSize(w, h, false);
      }
      const cam = this.camera;
      const distance = 126,
        e = this.elevation,
        heading = this.yaw;
      const half = Math.max(33.8, (46 * h) / w) / this.zoom;
      cam.top = half;
      cam.bottom = -half;
      cam.left = (-half * w) / h;
      cam.right = (half * w) / h;
      cam.position.set(
        distance * Math.sin(heading) * Math.cos(e),
        distance * Math.sin(e),
        distance * Math.cos(heading) * Math.cos(e),
      );
      cam.position.y += 1.2;
      cam.lookAt(0, 1.2, 0);
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
    }
    vehicle(v, pose, t, active) {
      const id = v.id;
      active.add(id);
      const paint = (id * 3 + Math.floor(id / 4)) % paintwork.length;
      const variant = v.kind + "-" + ([0, 1, 5].includes(v.kind) ? paint : 0);
      let car = this.cars.get(id);
      if (car && car.variant !== variant) {
        car.g.removeFromParent();
        this.cars.delete(id);
        car = null;
      }
      if (!car) {
        if (!this.geos.has(variant)) this.geos.set(variant, vehicle(v.kind, paint));
        const g = group(this.scene);
        const mesh = ready(new T.Mesh(this.geos.get(variant), colored));
        g.add(mesh);
        const w =
          v.kind === 1 || v.kind === 5 ? 1.45 : v.kind === 3 || v.kind === 4 || v.kind === 7 ? 3.75 : 2.98;
        panel(g, contact, 0, 0.012, 0, w, J.lengths[v.kind] * 1.46, true);
        car = { g, variant };
        if (v.kind >= 6) {
          const y = v.kind === 7 ? 3.04 : v.kind === 6 ? 2.41 : 2,
            z = v.kind === 7 ? 2.6 : v.kind === 6 ? 1.22 : 0;
          car.flash = [lamp(g, 0xff172f, -0.34, y, z, 0.26), lamp(g, 0x1275ff, 0.34, y, z, 0.26)];
        }
        this.cars.set(id, car);
      }

      car.g.position.set(pose.x, 0.055, pose.z);
      car.g.rotation.y = pose.yaw;
      if (car.flash) car.flash.forEach((bulb, i) => (bulb.visible = Math.floor(t * 3) % 2 === i));
    }
    pedestrians(n, frac, t) {
      let count = 0;
      const place = (x, z, moving) => {
        if (!this.people[count]) {
          const g = group(this.scene);
          g.add(ready(new T.Mesh(this.personGeo, colored)));
          const legs = [-1, 1].map((s) => {
            const thigh = group(g, s * 0.125, 0.75, 0);
            const part = new T.Mesh(cube, new T.MeshLambertMaterial({ color: ink }));
            part.scale.set(0.18, 0.74, 0.24);
            part.position.y = -0.35;
            thigh.add(ready(part));
            return thigh;
          });
          this.people.push({ g, legs });
        }
        const { g, legs } = this.people[count++];
        g.visible = true;
        g.position.set(x, Math.abs(x) > 8.25 ? 0.21 : 0.04, z);
        g.rotation.y = -quarter;
        legs.forEach((leg, i) => (leg.rotation.x = moving ? Math.sin(t * 6 + i * PI) * 0.45 : 0));
      };
      n.walk.slice(0, 5).forEach((_, i) => place(8.91 + i * 0.49, -11.4));
      if (n.phase === "walk")
        n.crossing.slice(0, 6).forEach((_, i) => {
          const progress = Math.min(1, (n.age + frac) / n.duration);
          place(8.93 - 17.86 * progress + (i % 2) * 0.48, -10.67 - Math.floor(i / 2) * 0.64, true);
        });
      for (let i = count; i < this.people.length; i++) this.people[i].g.visible = false;
    }
    draw(net, frac) {
      if (!this.canvas.clientWidth || !this.canvas.clientHeight) return;
      this.net = net;
      this.frac = frac;
      this.cameraSetup();
      const active = new Set(),
        n = net.nodes[0],
        now = net.t - 1 + frac;
      const movement = J.focus(net);
      this.showRoute(movement);
      const proj = new T.Vector3();
      this.arms.forEach((arm, d) => {
        const state = Traffic.lightFor(n, d);
        arm.lane.visible = state === "green";
        arm.barricade.visible = n.closed[d];
        arm.bulbs.forEach(
          (bulb, i) => (bulb.visible = arm.farBulbs[i].visible = state === ["red", "amber", "green"][i]),
        );
        const label = arm.label;
        const pos = J.point(d, d % 2 ? 31 : 25, J.width(d) + 5.5);
        proj.set(pos.x, 1.3, pos.z).project(this.camera);
        const pad = label.offsetWidth / 2 + 6;
        label.style.left =
          Math.max(pad, Math.min(this.width - pad, this.width * (0.5 + proj.x * 0.5))) + "px";
        label.style.top = Math.max(24, Math.min(this.height - 26, this.height * (0.5 - proj.y * 0.5))) + "px";
        label.dataset.state = state;
        label.classList.toggle("priority", Boolean(movement?.rescue && movement.d === d));
        label.querySelector("b").textContent = String(n.q[d].length);
      });
      J.vehicles(net, frac, (v, pose) => this.vehicle(v, pose, now, active));
      for (const [id, car] of this.cars)
        if (!active.has(id)) {
          car.g.removeFromParent();
          this.cars.delete(id);
        }
      this.pedestrians(n, frac, now);
      this.renderer.render(this.scene, this.camera);
    }
  }
  root.StreetView = StreetView;
})(globalThis);
