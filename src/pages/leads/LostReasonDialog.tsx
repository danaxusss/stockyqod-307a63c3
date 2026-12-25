import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../components/ui/dialog';
import { btnSecondary } from '../../components/backoffice/BackOfficeUi';
import { LOST_REASONS } from '../../utils/leadLogic';

export function LostReasonDialog({ name, onChoose, onClose }: { name: string; onChoose: (reason: string) => void; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Pourquoi ce lead est-il perdu ?</DialogTitle><DialogDescription>{name}</DialogDescription></DialogHeader>
        <div className="grid gap-2 sm:grid-cols-2">{LOST_REASONS.map(reason => <button key={reason} className={btnSecondary} onClick={() => onChoose(reason)}>{reason}</button>)}</div>
      </DialogContent>
    </Dialog>
  );
}
