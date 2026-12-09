"use client";

import { ActionButton } from "../../../components/action-button";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import type { WorkspaceTask } from "@contracts/workspaces";
import { SelectField } from "../../../components/select-field";

const input =
    "auth-field min-h-(--vd-target) w-full border border-control-line bg-canvas px-3 text-base";

export function TaskControls({
    caseId,
    csrfToken,
    task,
    members,
}: {
    caseId: string;
    csrfToken: string;
    task?: WorkspaceTask;
    members: { id: string; name: string }[];
}) {
    const router = useRouter();
    const running = useRef(false);
    const [pending, setPending] = useState(false);
    const [message, setMessage] = useState("");
    const [failed, setFailed] = useState(false);

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (running.current) return;
        const form = event.currentTarget;
        const fields = new FormData(form);
        const patch = task
            ? { taskId: task.id, status: fields.get("status") }
            : {
                  title: fields.get("title"),
                  description: fields.get("description"),
                  ...(fields.get("assignee")
                      ? { assignedToIds: [fields.get("assignee")] }
                      : {}),
              };
        running.current = true;
        setPending(true);
        setMessage("");
        try {
            const response = await fetch("/api/workspaces/tasks", {
                method: task ? "PATCH" : "POST",
                headers: {
                    "Content-Type": "application/json",
                    "x-csrf-token": csrfToken,
                },
                body: JSON.stringify({ caseId, ...patch }),
            });
            const reply: { success?: boolean; error?: string } =
                await response.json();
            if (!response.ok || !reply.success) {
                setFailed(true);
                setMessage(reply.error || "Couldn’t save the task. Try again.");
                return;
            }
            setFailed(false);
            setMessage(task ? "Task updated." : "Task added.");
            if (!task) form.reset();
            router.refresh();
        } catch {
            setFailed(true);
            setMessage("Couldn’t reach VinDevs. Try again.");
        } finally {
            running.current = false;
            setPending(false);
        }
    }

    return (
        <form
            onSubmit={submit}
            className="grid min-w-0 gap-2"
            aria-label={task ? `Update ${task.title}` : "Add a task"}
        >
            {task ? (
                <SelectField
                    name="status"
                    label="Task status"
                    value={task.status}
                    options={[
                        { value: "todo", label: "To do" },
                        { value: "doing", label: "In progress" },
                        { value: "done", label: "Done" },
                    ]}
                />
            ) : (
                <>
                    <label className="grid gap-2 text-sm font-medium">
                        Task name
                        <input
                            name="title"
                            className={input}
                            maxLength={180}
                            required
                        />
                    </label>
                    <label className="grid gap-2 text-sm font-medium">
                        Details{" "}
                        <textarea
                            name="description"
                            className={`${input} py-2`}
                            rows={2}
                            maxLength={4000}
                        />
                    </label>
                    {members.length > 0 && (
                        <SelectField
                            name="assignee"
                            label="Who will do it?"
                            options={[
                                { value: "", label: "Anyone on the project" },
                                ...members.map(({ id, name }) => ({
                                    value: id,
                                    label: name,
                                })),
                            ]}
                        />
                    )}
                </>
            )}
            <ActionButton
                className={`${task ? "legal-link border border-control-line" : "vd-primary"} min-h-(--vd-target) w-fit px-3 text-sm font-semibold disabled:opacity-75`}
                type="submit"
                busy={pending}
                pendingLabel={"Saving…"}
            >
                {task ? "Update status" : "Add task"}
            </ActionButton>
            {message && (
                <p
                    className={`text-sm ${failed ? "text-(--vd-danger-text)" : "text-ink-muted"}`}
                    role={failed ? "alert" : "status"}
                >
                    {message}
                </p>
            )}
        </form>
    );
}
