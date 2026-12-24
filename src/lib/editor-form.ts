import type { Field } from "@/lib/canonical-fields";
import { deriveHashtag, deriveInitials, displayDateToIso, isoToLocal } from "@/lib/derive";
import {
  banglaTree,
  bilingualFields,
  primaryFieldId,
  readPath,
  readValue,
  type GroupItem,
  type TemplateSnapshot,
} from "@/lib/fields";
import { normaliseValue, validateField } from "@/lib/field-schema";

export type FormValue = string | boolean | GroupItem[];

export interface FormState {
  values: Record<string, FormValue>;
  translations: Record<string, string>;
  touched: Set<string>;
  visited?: ReadonlySet<string>;
}

const NAME_PATHS = ["couple.name1", "couple.name2"];

function seedGroupItems(snapshot: TemplateSnapshot, field: Field): GroupItem[] {
  const english = readValue(snapshot.defaults, field.path);
  const bn = banglaTree(snapshot.translations);
  const bangla = bn ? readValue(bn, field.path) : undefined;
  const items = Array.isArray(english) ? (english as Record<string, unknown>[]) : [];
  const bnItems = Array.isArray(bangla) ? (bangla as Record<string, unknown>[]) : [];

  return items.map((item, index) => {
    const value: GroupItem = {};
    for (const itemField of field.itemFields ?? []) {
      if (itemField.type === "datetime") {
        const date = readPath(item, ["calDate"]);
        const time = readPath(item, itemField.path);
        value[itemField.id] =
          /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time) ? `${date}T${time}` : "";
        continue;
      }
      value[itemField.id] = readPath(item, itemField.path);
    }

    if (bn) {
      const bnValue: Record<string, string> = {};
      for (const itemField of field.itemFields ?? []) {
        if (itemField.bilingual)
          bnValue[itemField.id] = readPath(bnItems[index] ?? {}, itemField.path);
      }
      value.bn = bnValue;
    }
    return value;
  });
}

export function seedValues(snapshot: TemplateSnapshot, fields: Field[]): Record<string, FormValue> {
  return Object.fromEntries(
    fields.map((field) => {
      if (field.type === "group") return [field.id, seedGroupItems(snapshot, field)];
      const value = readPath(snapshot.defaults, field.path);
      if (field.type === "toggle")
        return [field.id, readValue(snapshot.defaults, field.path) !== false];
      if (field.type === "datetime") return [field.id, isoToLocal(value)];
      return [field.id, field.type === "date" ? displayDateToIso(value) : value];
    }),
  );
}

function nameValue(values: Record<string, FormValue>, fields: Field[], path: string): string {
  const field = fields.find((item) => item.path.join(".") === path);
  const value = field ? values[field.id] : undefined;
  return typeof value === "string" ? value : "";
}

export function seedTranslations(
  snapshot: TemplateSnapshot,
  fields: Field[],
): Record<string, string> {
  const bn = banglaTree(snapshot.translations);
  if (!bn) return {};
  return Object.fromEntries(
    bilingualFields(snapshot, fields)
      .filter((field) => field.type !== "group")
      .map((field) => [field.id, readPath(bn, field.path)]),
  );
}

export function nextForm(
  snapshot: TemplateSnapshot,
  fields: Field[],
  prev: FormState,
  field: Field,
  raw: string,
  bn = false,
): FormState {
  if (bn) {
    return {
      ...prev,
      translations: { ...prev.translations, [field.id]: raw },
      touched: new Set(prev.touched).add(`${field.id}:bn`),
    };
  }

  const values = { ...prev.values, [field.id]: normaliseValue(field, raw) };
  const touched = field.derived ? new Set(prev.touched).add(field.id) : prev.touched;

  if (!NAME_PATHS.includes(field.path.join("."))) return { ...prev, values, touched };

  const name1 = nameValue(values, fields, NAME_PATHS[0]!);
  const name2 = nameValue(values, fields, NAME_PATHS[1]!);
  for (const derived of fields) {
    if (!derived.derived || touched.has(derived.id)) continue;
    const next =
      derived.derived === "initials"
        ? deriveInitials(name1, name2, readPath(snapshot.defaults, derived.path))
        : deriveHashtag(name1, name2);
    if (next) values[derived.id] = next;
  }

  return { ...prev, values, touched };
}

function groupItems(state: FormState, groupId: string): GroupItem[] {
  const value = state.values[groupId];
  return Array.isArray(value) ? value : [];
}

function withGroupItems(
  state: FormState,
  groupId: string,
  items: GroupItem[],
  changed: { touched?: ReadonlySet<string>; visited?: ReadonlySet<string> } = {},
): FormState {
  return {
    ...state,
    values: { ...state.values, [groupId]: items },
    touched: new Set(changed.touched ?? state.touched),
    ...(changed.visited ? { visited: changed.visited } : {}),
  };
}

export function markVisited(state: FormState, key: string): FormState {
  return { ...state, visited: new Set(state.visited).add(key) };
}

function remapGroupKeys(
  keys: ReadonlySet<string> | undefined,
  groupId: string,
  map: (index: number) => number | null,
): Set<string> {
  const next = new Set<string>();
  for (const key of keys ?? []) {
    const [group, index, ...rest] = key.split(".");
    if (group !== groupId || rest.length === 0) {
      next.add(key);
      continue;
    }
    const moved = map(Number(index));
    if (moved !== null) next.add([group, moved, ...rest].join("."));
  }
  return next;
}

export function editGroupItem(
  state: FormState,
  group: Field,
  index: number,
  itemField: Field,
  raw: string,
  bn = false,
): FormState {
  const items = groupItems(state, group.id).map((item, position) => {
    if (position !== index) return item;
    if (!bn) return { ...item, [itemField.id]: raw };
    return { ...item, bn: { ...item.bn, [itemField.id]: raw } };
  });
  return withGroupItems(state, group.id, items);
}

export function setItemInherits(
  state: FormState,
  group: Field,
  index: number,
  itemField: Field,
  different: boolean,
): FormState {
  const primaryId = primaryFieldId(itemField.id);
  const english = state.values[primaryId];
  const bangla = state.translations[primaryId] ?? "";
  const key = `${group.id}.${index}.${itemField.id}`;
  const touched = new Set(state.touched);
  if (different) touched.add(key);
  else touched.delete(key);

  const items = groupItems(state, group.id).map((item, position) => {
    if (position !== index) return item;
    const next: GroupItem = {
      ...item,
      [itemField.id]: different && typeof english === "string" ? english : "",
    };
    if (itemField.bilingual) {
      next.bn = { ...item.bn, [itemField.id]: different ? bangla : "" };
    }
    return next;
  });
  return withGroupItems(state, group.id, items, { touched });
}

export function addGroupItem(state: FormState, group: Field): FormState {
  const items = groupItems(state, group.id);
  if (items.length >= (group.max ?? Infinity)) return state;
  return withGroupItems(state, group.id, [...items, { bn: {} }]);
}

export function removeGroupItem(state: FormState, group: Field, index: number): FormState {
  const items = groupItems(state, group.id);
  if (items.length <= Math.max(group.min ?? 0, 1)) return state;
  const map = (position: number) =>
    position === index ? null : position > index ? position - 1 : position;
  return withGroupItems(
    state,
    group.id,
    items.filter((_, position) => position !== index),
    {
      touched: remapGroupKeys(state.touched, group.id, map),
      visited: remapGroupKeys(state.visited, group.id, map),
    },
  );
}

export function moveGroupItem(
  state: FormState,
  group: Field,
  index: number,
  offset: -1 | 1,
): FormState {
  const items = groupItems(state, group.id);
  const target = index + offset;
  if (target < 0 || target >= items.length) return state;
  const next = [...items];
  next[index] = items[target]!;
  next[target] = items[index]!;
  const map = (position: number) =>
    position === index ? target : position === target ? index : position;
  return withGroupItems(state, group.id, next, {
    touched: remapGroupKeys(state.touched, group.id, map),
    visited: remapGroupKeys(state.visited, group.id, map),
  });
}

export function sectionGroups(fields: Field[]): [string, Field[]][] {
  const sections = new Map<string, Field[]>();
  for (const field of fields) {
    const section = field.section ?? "Details";
    sections.set(section, [...(sections.get(section) ?? []), field]);
  }
  return [...sections];
}

interface MissingAnswer {
  key: string;
  label: string;
  error: string;
}

function missingList(
  fields: Field[],
  form: Pick<FormState, "values" | "translations" | "touched">,
  bilingual: boolean,
): MissingAnswer[] {
  const missing: MissingAnswer[] = [];
  const add = (key: string, label: string, error: string | undefined) => {
    if (error) missing.push({ key, label, error });
  };
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const bnLabel = (field: Field) => field.labelBn ?? field.label ?? field.id;

  for (const [, sectionFields] of sectionGroups(fields)) {
    for (const field of sectionFields) {
      if (field.type === "group") {
        const items = form.values[field.id];
        if (!Array.isArray(items)) continue;
        items.forEach((item, index) => {
          const title = `${field.itemLabel ?? "Item"} ${index + 1}`;
          for (const itemField of field.itemFields ?? []) {
            const key = `${field.id}.${index}.${itemField.id}`;
            if (itemField.inherits && !form.touched.has(key)) continue;
            add(
              key,
              `${title}: ${itemField.label ?? itemField.id}`,
              validateField(itemField, text(item[itemField.id])),
            );
            if (!bilingual || !itemField.bilingual) continue;
            add(
              `${key}:bn`,
              `${title}: ${bnLabel(itemField)}`,
              validateField(itemField, text(item.bn?.[itemField.id])),
            );
          }
        });
        continue;
      }
      if (field.type === "toggle" || !(field.id in form.values)) continue;
      add(field.id, field.label ?? field.id, validateField(field, text(form.values[field.id])));
      if (!bilingual || !(field.id in form.translations)) continue;
      add(
        `${field.id}:bn`,
        bnLabel(field),
        validateField(field, text(form.translations[field.id])),
      );
    }
  }
  return missing;
}

export function formErrors(
  fields: Field[],
  form: Pick<FormState, "values" | "translations" | "touched">,
  bilingual: boolean,
): Record<string, string> {
  return Object.fromEntries(
    missingList(fields, form, bilingual).map(({ key, error }) => [key, error]),
  );
}

export function missingAnswers(
  fields: Field[],
  form: Pick<FormState, "values" | "translations" | "touched">,
  bilingual: boolean,
): { count: number; first?: { key: string; label: string } } {
  const missing = missingList(fields, form, bilingual);
  const [first] = missing;
  return {
    count: missing.length,
    ...(first ? { first: { key: first.key, label: first.label } } : {}),
  };
}
