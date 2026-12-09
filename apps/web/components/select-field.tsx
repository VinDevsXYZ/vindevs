"use client";

import { useEffect, useId, useRef } from "react";
import { mountSelect } from "../design/select.js";

export type SelectOption = { value: string; label: string };

export function SelectField({
    options,
    name,
    label,
    value,
    onChange,
}: {
    options: readonly SelectOption[];
    name: string;
    label: string;
    value?: string;
    onChange?: (value: string) => void;
}) {
    const selected =
        options.find((option) => option.value === value) ?? options[0];
    const root = useRef<HTMLDivElement>(null);
    const id = useId();
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    useEffect(() => {
        const el = root.current;
        if (!el) return;
        const change = (event: Event) =>
            onChangeRef.current?.(
                (event as CustomEvent<{ value: string }>).detail.value,
            );
        el.addEventListener("vd-select:change", change);
        return () => el.removeEventListener("vd-select:change", change);
    }, []);
    useEffect(() => {
        const el = root.current;
        if (!el) return;
        const input = el.querySelector("input");
        if (input) input.value = selected?.value ?? "";
        el.querySelectorAll<HTMLElement>('[role="option"]').forEach((option) =>
            option.setAttribute(
                "aria-selected",
                String(option.dataset.value === selected?.value),
            ),
        );
        const label = el.querySelector(".vd-select__value");
        if (label) label.textContent = selected?.label ?? "";
    }, [selected?.value, selected?.label]);
    useEffect(() => {
        if (root.current) return mountSelect(root.current);
    }, []);

    return (
        <div className="grid min-w-0 grid-cols-1 gap-2">
            <span id={`${id}-label`} className="text-sm font-medium">
                {label}
            </span>
            <div ref={root} data-vd-select className="vd-select">
                <button
                    type="button"
                    className="vd-select__trigger min-h-(--vd-target)"
                    aria-haspopup="listbox"
                    aria-expanded="false"
                    aria-controls={`${id}-options`}
                    aria-labelledby={`${id}-label ${id}-value`}
                >
                    <span className="vd-select__value" id={`${id}-value`}>
                        {selected?.label}
                    </span>
                    <svg
                        className="vd-select__chevron"
                        aria-hidden="true"
                        viewBox="0 0 16 16"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    >
                        <path d="M4 6l4 4 4-4" />
                    </svg>
                </button>
                <div
                    className="vd-select__panel"
                    id={`${id}-options`}
                    role="listbox"
                    aria-labelledby={`${id}-label`}
                    tabIndex={-1}
                    hidden
                >
                    {options.map((option) => (
                        <div
                            className="vd-select__option"
                            key={option.value}
                            id={`${id}-${option.value}`}
                            role="option"
                            aria-selected={option.value === selected?.value}
                            data-value={option.value}
                            data-label={option.label}
                        >
                            <svg
                                className="vd-select__check"
                                aria-hidden="true"
                                viewBox="0 0 16 16"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                            >
                                <path d="M3 8.5l3.5 3.5L13 5" />
                            </svg>
                            {option.label}
                        </div>
                    ))}
                </div>
                <input
                    type="hidden"
                    name={name}
                    defaultValue={selected?.value}
                />
            </div>
        </div>
    );
}
