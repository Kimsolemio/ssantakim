import { useState } from "react";
import { allergenList, decodeBabyLink, encodeBabyLink, localDate, mergeBabyLink, type BabyProfile } from "@cook/shared";
import { Sheet } from "../../components/Sheet";
import { Banner } from "../../components/ui/Banner";
import { Button } from "../../components/ui/Button";
import { ChoiceChip } from "../../components/ui/Chip";
import { DateField, TextField } from "../../components/ui/Field";
import { useToast } from "../../components/ui/Toast";
import { useFamily } from "../../lib/family";
import { settle, writeErrorMessage } from "../../lib/write";

/** 이유식 세팅: 아기 이름(선택)·생일·알레르기. 이유식을 시작한 날은 있으면 고칠 수 있다 */
export function BabySetupSheet({ baby, onClose }: { baby: BabyProfile | null; onClose: () => void }) {
  const { saveBaby, replaceBaby } = useFamily();
  const [code, setCode] = useState("");
  const toast = useToast();
  const today = localDate();
  const [name, setName] = useState(baby?.name ?? "");
  const [birth, setBirth] = useState(baby?.birth ?? "");
  const [startedAt, setStartedAt] = useState(baby?.startedAt ?? "");
  const [allergies, setAllergies] = useState<string[]>(baby?.allergies ?? []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const future = !!birth && birth > today;

  const save = async () => {
    if (!birth || future) { setErr("태어난 날을 확인해 주세요"); return; }
    if (startedAt && (startedAt < birth || startedAt > today)) { setErr("이유식 시작일을 확인해 주세요"); return; }
    setBusy(true); setErr(null);
    try {
      await settle(saveBaby({ name: name.trim().slice(0, 20), birth, startedAt: startedAt || null, allergies }));
      toast.show("이유식 세팅을 저장했어요", { kind: "done" });
      onClose();
    } catch (e) { setErr(writeErrorMessage(e)); setBusy(false); }
  };

  return (
    <Sheet title="이유식 세팅" testId="baby-setup" onClose={onClose} footer={
      <>
        {err && <p className="mb-2 text-caption text-danger">{err}</p>}
        <Button block loading={busy} disabled={!birth} onClick={() => void save()}>저장</Button>
        {baby && (
          <Button variant="ghost" size="md" block className="mt-1" onClick={() => {
            if (!window.confirm("이유식 세팅과 먹어 본 재료 기록을 모두 지울까요? 되돌릴 수 없어요")) return;
            void settle(saveBaby(null)).then(onClose).catch((e) => setErr(writeErrorMessage(e)));
          }}>이유식 세팅 지우기</Button>
        )}
      </>
    }>
      <div className="flex flex-col gap-6 pb-2 pt-2">
        <DateField label="태어난 날" aria-label="태어난 날" value={birth} onChange={setBirth} placeholder="날짜 고르기" helper="개월 수에 맞는 재료와 양을 보여 줘요. 일찍 태어났다면 시작 시기를 의사와 먼저 상의해요" />
        <TextField label="이름이나 별명 (선택)" placeholder="예: 우리 아기" maxLength={20} value={name} onChange={(e) => setName(e.target.value)} />
        <section>
          <h3 className="text-caption font-semibold text-ink-2">알레르기가 있거나 의심되는 것</h3>
          <p className="mb-3 mt-1 text-caption text-ink-3">고른 재료는 개월 수가 지나도 막아 둬요</p>
          <div className="flex flex-wrap gap-2">
            {allergenList.map((a) => {
              const on = allergies.includes(a.id);
              return <ChoiceChip key={a.id} on={on} onClick={() => setAllergies((l) => (on ? l.filter((x) => x !== a.id) : [...l, a.id]))}>{a.label}</ChoiceChip>;
            })}
          </div>
        </section>
        {baby?.startedAt && <DateField label="이유식을 시작한 날" aria-label="이유식을 시작한 날" value={startedAt} onChange={setStartedAt} placeholder="아직 시작 전" />}
        <section>
          <h3 className="text-caption font-semibold text-ink-2">아이하루와 맞추기</h3>
          <p className="mb-3 mt-1 text-caption text-ink-3">아이하루의 이유식 화면에서 복사한 코드를 붙여 넣으면 생일, 알레르기, 먹어 본 재료를 합쳐요</p>
          <div className="flex items-start gap-2">
            <TextField wrapClass="min-w-0 flex-1" placeholder="EUS1.…" aria-label="아이하루 코드" autoComplete="off" autoCapitalize="none" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} />
            <Button size="md" variant="secondary" disabled={!code.trim() || busy} onClick={() => {
              const inc = decodeBabyLink(code);
              if (!inc) { setErr("코드를 읽지 못했어요. 처음부터 끝까지 복사했는지 확인해 주세요"); return; }
              if (baby && baby.birth !== inc.birth) { setErr(`태어난 날이 달라요. 여기는 ${baby.birth}, 코드는 ${inc.birth}이에요. 다른 아기의 기록일 수 있어 합치지 않았어요`); return; }
              setBusy(true); setErr(null);
              const merged = mergeBabyLink(baby, inc);
              settle(replaceBaby(merged)).then(() => { toast.show(`합쳤어요 · 먹어 본 재료 ${Object.keys(merged.tried).length}가지`, { kind: "done" }); onClose(); })
                .catch((e) => { setErr(writeErrorMessage(e)); setBusy(false); });
            }}>합치기</Button>
          </div>
          {baby && (
            <Button size="md" variant="ghost" className="mt-1" onClick={() => {
              navigator.clipboard.writeText(encodeBabyLink(baby)).then(() => toast.show("코드를 복사했어요. 아이하루 이유식 화면에 붙여 넣어 주세요", { kind: "done" })).catch(() => setErr("복사하지 못했어요"));
            }}>아이하루로 보낼 코드 복사</Button>
          )}
        </section>
        <Banner kind="info">심한 아토피가 있거나 음식에 반응한 적이 있으면 시작 전에 소아청소년과와 상의해요</Banner>
        <p className="text-caption text-ink-3">가족끼리만 보여요. AI에는 이름과 생일을 보내지 않고 개월 수, 알레르기, 먹어 본 재료만 보내요</p>
      </div>
    </Sheet>
  );
}
