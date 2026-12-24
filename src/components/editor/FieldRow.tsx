import { useId } from "react";
import type { ChangeEvent } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Field } from "@/lib/canonical-fields";
import { MONOGRAM_MAX } from "@/lib/field-schema";

export type Language = "en" | "bn" | "both";

interface BnInput {
  value: string;
  error?: string | undefined;
  placeholder?: string | undefined;
  onChange: (field: Field, value: string) => void;
  onBlur: (field: Field) => void;
}

interface FieldRowProps {
  field: Field;
  value: string;
  error?: string | undefined;
  onChange: (field: Field, value: string) => void;
  onBlur: (field: Field) => void;
  bn?: BnInput | undefined;
  language?: Language;
  disabled?: boolean;
  placeholder?: string | undefined;
  idPrefix?: string | undefined;
}

interface InputBlockProps {
  id: string;
  label: string;
  field: Field;
  value: string;
  error?: string | undefined;
  hint?: string | undefined;
  warning?: string | undefined;
  maxLength?: number | undefined;
  disabled?: boolean | undefined;
  placeholder?: string | undefined;
  onChange: (field: Field, value: string) => void;
  onBlur: (field: Field) => void;
}

const INPUT_TYPES = {
  tel: "tel",
  email: "email",
  datetime: "datetime-local",
  date: "date",
} as const;

function InputBlock({
  id,
  label,
  field,
  value,
  error,
  hint,
  warning,
  maxLength,
  disabled,
  placeholder,
  onChange,
  onBlur,
}: InputBlockProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const warningId = `${id}-warning`;

  const describedBy =
    [hint && hintId, warning && warningId, error && errorId].filter(Boolean).join(" ") || undefined;

  const shared = {
    id,
    value,
    disabled,
    placeholder,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": describedBy,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      onChange(field, event.target.value),
    onBlur: () => onBlur(field),
  };

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {field.type === "textarea" ? (
        <Textarea rows={3} {...shared} />
      ) : (
        <Input
          type={INPUT_TYPES[field.type as keyof typeof INPUT_TYPES] ?? "text"}
          maxLength={maxLength}
          {...shared}
        />
      )}
      {hint && (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {warning && (
        <p id={warningId} className="text-xs text-amber-600">
          {warning}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

export function FieldRow({
  field,
  value,
  error,
  onChange,
  onBlur,
  bn,
  language = "both",
  disabled,
  placeholder,
  idPrefix,
}: FieldRowProps) {
  const generatedId = useId();
  const enId = idPrefix ?? generatedId;
  const isMonogram = field.derived === "initials";

  const warning =
    !error && isMonogram && value.replace(/\s/g, "").length > 4
      ? "Longer monograms may not fit on the wax seal."
      : undefined;

  return (
    <div className="space-y-3">
      <div hidden={language === "bn"}>
        <InputBlock
          id={enId}
          label={field.label ?? field.id}
          field={field}
          value={value}
          error={error}
          hint={field.hint}
          warning={warning}
          maxLength={isMonogram ? MONOGRAM_MAX : undefined}
          disabled={disabled}
          placeholder={placeholder}
          onChange={onChange}
          onBlur={onBlur}
        />
      </div>
      {bn && (
        <div lang="bn" hidden={language === "en"}>
          <InputBlock
            id={`${idPrefix ?? field.id}-bn`}
            label={field.labelBn ?? field.label ?? field.id}
            field={field}
            value={bn.value}
            error={bn.error}
            disabled={disabled}
            placeholder={bn.placeholder}
            onChange={bn.onChange}
            onBlur={bn.onBlur}
          />
        </div>
      )}
    </div>
  );
}
