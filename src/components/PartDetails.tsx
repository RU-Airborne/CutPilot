import { useEffect, useState } from 'react';
import {
  X,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Circle,
  History,
  Download,
  Merge,
  Split,
  Plus,
} from 'lucide-react';
import { GlassSelect } from './GlassSelect';
import PartLabel from './PartLabel';
import Profile from './Profile';
import StockFields from './StockFields';
import { dimensions, measurement, useUnits } from '../units';
import { stockThickness, validThickness } from '../stock';
import { cadReadyForReview, ready } from '../model';
import type { Part } from '../types';
import { taperWarning } from '../taper';
import { spareCount, targetCount } from '../quantities';
import MaterialSplit from './MaterialSplit';
import MaterialMerge from './MaterialMerge';
import QuantityInput from './QuantityInput';

export default function PartDetails({
  onClose,
  onResolve,
  part,
  materials = [],
  parts,
  copies = 1,
  siblings = [],
  linked = false,
  defaultSpare = 0,
  onHistory,
  waitingForCad = false,
  onPatch,
  onTrack,
  onSplit,
  onMerge,
  onExport,
  busy,
}: {
  onClose?: () => void;
  onResolve?: (reuse: boolean) => void;
  part: Part;
  siblings?: Part[];
  linked?: boolean;
  onMerge?: (ids: string[], keepId: string) => void;
  materials?: string[];
  parts?: Part[];
  copies?: number;
  defaultSpare?: number;
  onHistory?: () => void;
  waitingForCad?: boolean;
  onPatch: (patch: Partial<Part>) => void;
  onTrack: () => void;
  onSplit?: (ids: string[], material: string, original?: string) => void;
  onExport: () => void;
  busy: boolean;
}) {
  const { units } = useUnits();
  const [materialEditor, setMaterialEditor] = useState<'split' | 'merge'>();
  useEffect(() => setMaterialEditor(undefined), [part.id]);
  const target = targetCount(part),
    maxSpare = 100000 - part.quantity;
  const blocker = !part.included
    ? 'Include this part to review it'
    : part.sourceStale
      ? 'Refresh the CAD profile before review'
      : part.previousCut
        ? 'Compare previous cuts'
        : !part.profile
          ? 'No cut profile available'
          : !part.material.trim()
            ? 'Choose a material'
            : !validThickness(stockThickness(part))
              ? 'Choose a sheet thickness'
              : '';
  return (
    <section className="inspector">
      <div className="inspector-head">
        <PartLabel
          key={part.id + part.revision}
          part={part}
          linked={linked}
          onSave={(name) => onPatch({ name })}
        />
        <div className="inspector-head-actions" role="group" aria-label="Part actions">
          {onHistory && (
            <button
              className="part-history-button"
              aria-label="Part history"
              title="Part history"
              onClick={onHistory}
            >
              <History size={16} />
              <span>History</span>
            </button>
          )}
          <button
            className="include-button"
            aria-label="Include part"
            aria-pressed={part.included}
            title={part.included ? 'Exclude from cutting' : 'Include in cutting'}
            onClick={() => onPatch({ included: !part.included })}
          >
            {part.included ? <Check size={16} /> : <Plus size={16} />}
            <span>{part.included ? 'Included' : 'Include'}</span>
          </button>
          {onClose && (
            <button className="close-part" title="Close part" aria-label="Close part" onClick={onClose}>
              <X size={16} />
            </button>
          )}
        </div>
      </div>
      <div className="inspector-body" key={part.id}>
        {part.sourceStale && part.included && (
          <p className="cad-waiting" role="status">
            Showing the last loaded profile. You can still edit cut counts.
          </p>
        )}
        {part.previousCut && onResolve && <CutComparison part={part} onResolve={onResolve} />}
        {!part.previousCut && cadReadyForReview(part, waitingForCad) && (
          <div className="profile-warning cad-update-warning" role="alert">
            <AlertTriangle size={22} />
            <div>
              <strong>CAD updated</strong>
              <p>Check the new profile and mark this material group ready to cut.</p>
              {siblings.length > 0 && <p>Each material group needs its own review.</p>}
            </div>
          </div>
        )}
        {part.profile && part.issue && (
          <div className="profile-warning" role="note">
            <AlertTriangle size={22} />
            <div>
              <strong>Tapered part</strong>
              <p>{taperWarning(part)}</p>
            </div>
          </div>
        )}
        {(!part.previousCut || !onResolve) && (
          <div className="profile-card">
            <div className="profile-title">Cut profile</div>
            {part.profile && (
              <span className="profile-dimensions">
                {dimensions(part.profile.width, part.profile.height, units)}
              </span>
            )}
            <Profile part={part} showGrain />
            {!part.profile && <span className="profile-issue">{part.issue}</span>}
          </div>
        )}
        <div className="part-fields">
          <StockFields part={part} materials={materials} onPatch={onPatch} />
          <div className="material-group-actions">
            {!part.previousCut && onSplit && (part.instances?.length || 0) > 1 && part.quantity > 1 && (
              <button disabled={busy || part.sourceStale} onClick={() => setMaterialEditor('split')}>
                <Split size={14} aria-hidden="true" />
                Split by material…
              </button>
            )}
            {!part.previousCut && onMerge && siblings.length > 0 && (
              <button disabled={busy || part.sourceStale} onClick={() => setMaterialEditor('merge')}>
                <Merge size={14} aria-hidden="true" />
                Merge groups…
              </button>
            )}
            {siblings.length > 0 && <span>{siblings.length + 1} material groups</span>}
          </div>
          <div className="quantity-fields" key={part.id}>
            <div>
              <span className="quantity-label">Required</span>
              <QuantityInput
                label="Required quantity"
                value={part.quantity}
                min={1}
                max={100000 - spareCount(part)}
                onCommit={(quantity) => onPatch({ quantity })}
              />
            </div>
            <div>
              <span className="quantity-label">Spare</span>
              <QuantityInput
                label="Spare quantity"
                value={spareCount(part)}
                min={0}
                max={maxSpare}
                onCommit={(spare) =>
                  onPatch({ spare, spareOverride: spare !== Math.min(defaultSpare, maxSpare) })
                }
              />
            </div>
            <div>
              <span className="quantity-label">Total to cut</span>
              <output aria-label="Total to cut">{target}</output>
            </div>
          </div>
          <div className="field-pair">
            <label>
              Grain rule
              <GlassSelect
                value={part.grain}
                onChange={(v) => onPatch({ grain: v as Part['grain'] })}
                options={[
                  { value: 'parallel', label: 'Parallel' },
                  { value: 'perpendicular', label: 'Perpendicular' },
                  { value: 'free', label: 'Free' },
                ]}
              />
            </label>
            <label>
              Reference axis (°)
              <input
                type="number"
                disabled={part.grain === 'free'}
                value={part.grainAngle}
                onChange={(e) => onPatch({ grainAngle: Number(e.target.value) })}
              />
            </label>
          </div>
        </div>
      </div>
      <div className="inspector-actions readiness-actions">
        {part.included && (
          <button className="track-part-button" onClick={onTrack}>
            Cuts &amp; comments
            <ArrowRight size={14} />
          </button>
        )}
        {ready(part) && (
          <button disabled={busy} onClick={onExport}>
            <Download size={14} />
            Export PDF
          </button>
        )}
        <button
          className={'ready-button' + (ready(part) ? ' is-ready' : ' primary')}
          aria-pressed={ready(part)}
          title={
            blocker || (ready(part) ? 'Return this part to review' : 'Confirm the profile, stock and grain')
          }
          disabled={busy || !!blocker}
          onClick={() => onPatch({ reviewed: !ready(part) })}
        >
          {ready(part) ? <CheckCircle2 size={16} /> : <Circle size={16} />}
          {ready(part) ? 'Ready to cut' : blocker || 'Mark ready to cut'}
        </button>
      </div>
      {materialEditor === 'merge' && onMerge && siblings.length > 0 && (
        <MaterialMerge
          key={JSON.stringify([part, ...siblings].map((p) => [p.id, p.revision]))}
          parts={parts}
          part={part}
          siblings={siblings}
          linked={linked}
          onClose={() => setMaterialEditor(undefined)}
          onMerge={(ids, keepId) => {
            onMerge(ids, keepId);
            setMaterialEditor(undefined);
          }}
        />
      )}
      {materialEditor === 'split' && onSplit && !part.sourceStale && !part.previousCut && (
        <MaterialSplit
          key={JSON.stringify([part.id, part.revision, part.material, part.instances?.map((i) => i.id)])}
          parts={parts}
          siblings={siblings}
          copies={copies}
          part={part}
          materials={materials}
          onClose={() => setMaterialEditor(undefined)}
          onSplit={(ids, material, original) => {
            onSplit(ids, material, original);
            setMaterialEditor(undefined);
          }}
        />
      )}
    </section>
  );
}

function CutComparison({ part, onResolve }: { part: Part; onResolve: (reuse: boolean) => void }) {
  const old = part.previousCut!,
    { units } = useUnits();
  return (
    <section className="cut-comparison">
      <strong>CAD changed · {old.cut} previously cut</strong>
      <div className="compare-profiles">
        {[old, part].map(({ profile, thickness, material }, i) => (
          <div key={i}>
            <b>{i ? 'Current' : 'Previous'}</b>
            <Profile part={{ ...part, profile }} />
            {profile && <small>{dimensions(profile.width, profile.height, units)}</small>}
            <small>
              {material} {thickness !== null && measurement(thickness, units)}
            </small>
          </div>
        ))}
      </div>
      <p>Check the fit, holes and stock before reusing pieces. The previous count stays in history.</p>
      <div className="compare-actions">
        <button disabled={part.sourceStale} onClick={() => onResolve(false)}>
          {part.cut ? 'Keep current count' : 'Start at zero'}
        </button>
        {!part.cut && (
          <button disabled={part.sourceStale || !part.included} onClick={() => onResolve(true)}>
            Reuse {old.cut} {old.cut === 1 ? 'piece' : 'pieces'}
          </button>
        )}
      </div>
    </section>
  );
}
