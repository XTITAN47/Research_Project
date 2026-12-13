// Each hidden type gets a shape and a colour, so items can be told apart
// without reading their labels. The key below the charts explains them.

const SHAPES = ["circle", "triangle", "square", "diamond", "hexagon", "star"] as const;

export function typeIndex(label: string | number): number {
  if (typeof label === "number") return label;
  const letter = label.replace("Type-", "");
  return Math.max(0, letter.charCodeAt(0) - 65);
}

export function typeColor(label: string | number): string {
  return `var(--c${typeIndex(label) % 6})`;
}

export function TypeIcon({ type, size = 12 }: { type: string | number; size?: number }) {
  const i = typeIndex(type) % SHAPES.length;
  const fill = typeColor(type);
  const s = size;
  const h = s / 2;
  let shape;
  switch (SHAPES[i]) {
    case "circle":
      shape = <circle cx={h} cy={h} r={h - 1} />;
      break;
    case "triangle":
      shape = <polygon points={`${h},1 ${s - 1},${s - 1} 1,${s - 1}`} />;
      break;
    case "square":
      shape = <rect x={1.5} y={1.5} width={s - 3} height={s - 3} />;
      break;
    case "diamond":
      shape = <polygon points={`${h},0.5 ${s - 0.5},${h} ${h},${s - 0.5} 0.5,${h}`} />;
      break;
    case "hexagon": {
      const pts = Array.from({ length: 6 }, (_, k) => {
        const a = (Math.PI / 3) * k;
        return `${h + (h - 1) * Math.cos(a)},${h + (h - 1) * Math.sin(a)}`;
      });
      shape = <polygon points={pts.join(" ")} />;
      break;
    }
    default: {
      const pts = Array.from({ length: 10 }, (_, k) => {
        const r = k % 2 === 0 ? h - 0.5 : h * 0.45;
        const a = (Math.PI / 5) * k - Math.PI / 2;
        return `${h + r * Math.cos(a)},${h + r * Math.sin(a)}`;
      });
      shape = <polygon points={pts.join(" ")} />;
    }
  }
  return (
    <svg className="gl" width={s} height={s} viewBox={`0 0 ${s} ${s}`} fill={fill} aria-hidden="true">
      {shape}
    </svg>
  );
}

/** An item as a compact chip: shape for its type, name, and its depth as a subscript. */
export function ItemChip({ name, type, depth, extra = "" }: { name: string; type: string | number; depth?: number; extra?: string }) {
  const label = typeof type === "number" ? `Type-${String.fromCharCode(65 + type)}` : type;
  return (
    <span className={`chip ${extra}`} title={`${name}: ${label}${depth != null ? `, depth ${depth}` : ""}`}>
      <TypeIcon type={type} />
      {name}
      {depth != null && <sub>d{depth}</sub>}
    </span>
  );
}

/** The key the design shows above every view that draws items. */
export function IconKey({ types }: { types: string[] }) {
  return (
    <div className="clskey" aria-label="What the icons mean">
      <b>Icon key</b>
      {types.map((t, i) => (
        <span key={t}>
          <TypeIcon type={i} size={16} />
          {t}
        </span>
      ))}
      <span className="small">
        Shape and colour show an item's type, which is all the agent can see about it. Names are made up on purpose.{" "}
        <b>d1</b>, <b>d2</b>, <b>d3</b> = how many crafting steps the item is from the base items (d0).
      </span>
    </div>
  );
}
