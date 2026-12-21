"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Loader } from "@cloudflare/kumo";
import { Plus } from "@phosphor-icons/react";
import { toast } from "sonner";
import {
  deleteExampleAction,
  getDeletedExamplesAction,
  restoreExamplesAction,
} from "@/app/actions/required-documents";
import { EmptyNote, Panel } from "@/components/admin/page-kit";
import { RECOMMENDED_DOCUMENTS } from "@/lib/required-documents";

type Example = (typeof RECOMMENDED_DOCUMENTS)[number];

/** Admin > Documents: ready-made examples to add from. The office can delete the ones it doesn't need. */
export function RecommendedDocuments({
  added,
  disabled,
  onAdd,
}: {
  /** Titles already on the required list, in lowercase. */
  added: Set<string>;
  disabled: boolean;
  onAdd: (example: Example) => void;
}) {
  const [deleted, setDeleted] = useState<string[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await getDeletedExamplesAction().catch(() => null);
    // If it can't be read, show every example.
    setDeleted((old) => (res?.success ? res.data : (old ?? [])));
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  /** Without a title: every deleted example. */
  const restore = async (title?: string) => {
    setBusy(title ?? "all");
    const res = await restoreExamplesAction(title).catch(() => ({ success: false as const, error: "Couldn't bring it back." }));
    setBusy(null);
    if (!res.success) return void toast.error(res.error);
    toast.success(title ? `${title} is back` : "Deleted examples are back");
    void load();
  };

  const remove = async (title: string) => {
    setBusy(title);
    const res = await deleteExampleAction(title).catch(() => ({ success: false as const, error: "Couldn't delete the example." }));
    setBusy(null);
    if (!res.success) return void toast.error(res.error);
    setDeleted((d) => [...(d ?? []), title]);
    toast.success(`${title} deleted from the examples`, { action: { label: "Undo", onClick: () => void restore(title) } });
  };

  const shown = RECOMMENDED_DOCUMENTS.filter((r) => !deleted?.includes(r.title));
  const gone = RECOMMENDED_DOCUMENTS.length - shown.length;

  return (
    <Panel
      title="Recommended documents"
      description="Only examples. Tenants don't see these. Add one, then change the text to fit the mall. Deleting one here doesn't change your required documents."
      actions={
        gone > 0 && (
          <Button size="sm" variant="secondary" loading={busy === "all"} disabled={!!busy} onClick={() => restore()}>
            Bring back deleted ({gone})
          </Button>
        )
      }
    >
      {!deleted ? (
        <div className="flex justify-center py-12">
          <Loader />
        </div>
      ) : shown.length === 0 ? (
        <EmptyNote title="No examples left">You deleted them all. Bring them back at any time.</EmptyNote>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((r) => (
            <li key={r.title} className="flex flex-col justify-between gap-3 rounded-lg border border-kumo-line p-4">
              <div>
                <p className="text-sm font-medium text-kumo-default">{r.title}</p>
                <p className="mt-0.5 text-sm text-kumo-subtle">{r.description}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button size="sm" variant="secondary" icon={<Plus />} disabled={disabled} aria-label={`Add ${r.title}`} onClick={() => onAdd(r)}>
                  Add
                </Button>
                <Button
                  size="sm"
                  variant="secondary-destructive"
                  loading={busy === r.title}
                  disabled={!!busy}
                  aria-label={`Delete ${r.title} from the examples`}
                  onClick={() => remove(r.title)}
                >
                  Delete
                </Button>
                {added.has(r.title.toLowerCase()) && <span className="text-sm text-kumo-success">Already added</span>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
