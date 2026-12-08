import * as z from "zod/mini";

/**
 * The patch format: the only thing the AI may return. It never returns code
 * that runs; the client validates every op against this schema and applies it
 * to the live page itself.
 *
 * v0.1 ops: addClass, removeClass, setStyle, setText. setToken, setMotion and
 * setMaterial (3D) arrive in v0.2.
 */

/** CSS properties a patch may set inline. Positioning, content and anything that loads resources are left out. */
export const STYLE_PROPERTIES = [
  "color",
  "background-color",
  "background-image",
  "border",
  "border-color",
  "border-width",
  "border-style",
  "border-radius",
  "box-shadow",
  "outline",
  "outline-offset",
  "opacity",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "gap",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-decoration",
  "text-transform",
  "width",
  "height",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "display",
  "flex-direction",
  "flex-wrap",
  "align-items",
  "justify-content",
  "grid-template-columns",
  "transform",
  "transition",
  "filter",
  "backdrop-filter",
  "overflow",
  "white-space",
  "text-overflow",
  "cursor",
] as const;

export type StyleProperty = (typeof STYLE_PROPERTIES)[number];

/** A class name token: no spaces, quotes or angle brackets. Tailwind arbitrary values like `p-[3px]` are fine. */
const ClassName = z.string().check(
  z.minLength(1),
  z.maxLength(80),
  z.regex(/^[^\s"'<>`\\]+$/, "Not a single class name"),
);

/** CSS values that could load resources or break out of the declaration are refused. */
const StyleValue = z.string().check(
  z.minLength(1),
  z.maxLength(200),
  z.refine((v) => !/url\s*\(|expression\s*\(|javascript:|@import|[;{}<>]/i.test(v), "Unsafe CSS value"),
);

const Classes = z.array(ClassName).check(z.minLength(1), z.maxLength(20));

export const PatchOpSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("addClass"), classes: Classes }),
  z.object({ op: z.literal("removeClass"), classes: Classes }),
  z.object({ op: z.literal("setStyle"), property: z.enum(STYLE_PROPERTIES), value: StyleValue }),
  z.object({ op: z.literal("setText"), text: z.string().check(z.maxLength(500)) }),
]);

export const PatchSchema = z.object({
  /** One line for the user, e.g. "Layered shadow and a gold ring for depth". */
  summary: z.string().check(z.minLength(1), z.maxLength(200)),
  ops: z.array(PatchOpSchema).check(z.maxLength(12)),
  /**
   * Empty when the patch covers the request. Otherwise says what it could not
   * do, e.g. new elements, which need a coding agent.
   */
  note: z.string().check(z.maxLength(300)),
});

export type PatchOp = z.infer<typeof PatchOpSchema>;
export type Patch = z.infer<typeof PatchSchema>;

export type ParseResult = { ok: true; patch: Patch } | { ok: false; error: string };

/** Validate untrusted model output (a JSON string or an already parsed value). */
export function parsePatch(input: unknown): ParseResult {
  let value = input;
  if (typeof input === "string") {
    try {
      value = JSON.parse(input);
    } catch {
      return { ok: false, error: "The model did not return valid JSON." };
    }
  }
  const result = PatchSchema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    return { ok: false, error: `Invalid patch at ${issue.path.join(".") || "root"}: ${issue.message}` };
  }
  return { ok: true, patch: result.data };
}

/**
 * The same schema as JSON Schema, written by hand in the strict form that
 * constrained decoding needs (every property required, no extra keys).
 */
export const PATCH_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "ops", "note"],
  properties: {
    summary: { type: "string", description: "One short line describing the change for the user." },
    note: {
      type: "string",
      description: "Empty string if the ops fully cover the request; otherwise what could not be done and why.",
    },
    ops: {
      type: "array",
      items: {
        anyOf: [
          {
            type: "object",
            additionalProperties: false,
            required: ["op", "classes"],
            properties: {
              op: { type: "string", enum: ["addClass", "removeClass"] },
              classes: { type: "array", items: { type: "string" } },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["op", "property", "value"],
            properties: {
              op: { type: "string", enum: ["setStyle"] },
              property: { type: "string", enum: [...STYLE_PROPERTIES] },
              value: { type: "string" },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["op", "text"],
            properties: {
              op: { type: "string", enum: ["setText"] },
              text: { type: "string" },
            },
          },
        ],
      },
    },
  },
} as const;
