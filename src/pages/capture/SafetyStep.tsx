import { useState } from 'react';
import { Button } from '../../components/ui';
import { questionsFor } from '../../lib/rules';
import { cx } from '../../lib/util';
import { useStore } from '../../store';
import type { Answer, Home, Room } from '../../types';

const OPTIONS: { value: Answer; label: string; active: string }[] = [
  { value: 'yes', label: 'Yes', active: 'bg-slate-900 text-white' },
  { value: 'no', label: 'No', active: 'bg-slate-900 text-white' },
  { value: 'unsure', label: 'Not sure', active: 'bg-slate-500 text-white' },
];

export function SafetyStep({ home, room, onSaved }: { home: Home; room: Room; onSaved: () => void }) {
  const { updateRoom } = useStore();
  const questions = questionsFor(room.type);
  const [answers, setAnswers] = useState(room.answers);
  const answered = questions.filter((q) => answers[q.id]).length;

  const set = (id: string, a: Answer) => {
    const next = { ...answers, [id]: a };
    setAnswers(next);
    // Save each answer as it's given so nothing is lost if the user leaves.
    updateRoom(home.id, room.id, { answers: next });
  };

  return (
    <div className="flex flex-1 flex-col px-4 py-5">
      <h2 className="text-xl font-semibold">Safety check</h2>
      <p className="mt-1 text-sm text-slate-500">
        If you don't know, choose <span className="font-medium">Not sure</span>: it goes into the report as missing information, not as a risk.
      </p>

      <ol className="mt-5 space-y-3">
        {questions.map((q, i) => (
          <li key={q.id} className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
            <p className="text-sm font-medium">
              <span className="mr-1.5 text-slate-400">{i + 1}.</span>
              {q.text}
            </p>
            <div className="mt-3 grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 p-1">
              {OPTIONS.map((o) => (
                <button
                  key={o.value}
                  onClick={() => set(q.id, o.value)}
                  aria-pressed={answers[q.id] === o.value}
                  className={cx('rounded-lg py-2 text-sm font-semibold transition', answers[q.id] === o.value ? o.active : 'text-slate-600 hover:bg-white')}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ol>

      <div className="mt-auto pt-6">
        <Button block onClick={onSaved}>
          {answered === questions.length ? 'Finish room' : `Finish (${questions.length - answered} unanswered)`}
        </Button>
      </div>
    </div>
  );
}
