// What the expense form needs besides the entry itself. One copy, used by the Income & Expenses tab and by
// Project Status ("Add expense"), so both open exactly the same form with the same choices.
import { formatPesos } from '../../utils/ledgerMoney';
import type { ExpenseEntry, IncomeEntry, LedgerEntry } from '../../utils/ledgerStore';
import { distinctNames, summarize } from '../../utils/ledgerSummary';
import type { ChequeOption, CompanyBankAccount } from './EntryForms';

const EWALLET = /gcash|maya|grabpay|shopeepay|palawanpay|coins\.ph|seabank|gotyme|starpay/i;

export const deriveSuppliers = (entries: LedgerEntry[]): string[] =>
  distinctNames(entries.filter((e): e is ExpenseEntry => e.kind === 'EXPENSE').map((e) => e.supplier));

export const deriveChequeOptions = (entries: LedgerEntry[]): ChequeOption[] => {
  const use = summarize(entries).chequeUse;
  return entries
    .filter((e): e is IncomeEntry => e.kind === 'INCOME' && !e.voided && e.status !== 'BOUNCED')
    .map((c) => ({
      id: c.id,
      label: `Cheque ${c.chequeNo || '—'} · ${c.payer} · ${formatPesos(c.amountCents)}${c.projectRef ? ` · ${c.projectRef}` : ''}`,
      projectId: c.projectId,
      remainingCents: use.find((u) => u.id === c.id)?.remainingCents ?? c.amountCents,
    }));
};

export const deriveCompanyBankAccounts = (entries: LedgerEntry[]): CompanyBankAccount[] => {
  const list: CompanyBankAccount[] = [];
  const seen = new Set<string>();

  for (const e of entries) {
    if (e.kind !== 'INCOME' || e.voided) continue;
    const isEw = e.paymentMethod === 'E_WALLET' ||
      (e.depositAccount ? EWALLET.test(e.depositAccount) : false) ||
      (e.bankName ? EWALLET.test(e.bankName) : false);

    const isBankBal = isEw || e.paymentMethod === 'BANK_TRANSFER' || !!e.bankName || (!!e.depositAccount && e.depositAccount !== 'Cash on Hand');
    if (!isBankBal) continue;

    let bName = e.bankName?.trim() || '';
    let acct = (e.depositAccount && e.depositAccount !== 'Cash on Hand') ? e.depositAccount.trim() : '';

    if (acct.includes(' — Acct # ')) {
      const [left, right] = acct.split(' — Acct # ');
      if (!bName) bName = left.trim();
      acct = right.trim();
    } else if (acct.includes(' — Mobile # ')) {
      const [left, right] = acct.split(' — Mobile # ');
      if (!bName) bName = left.trim();
      acct = right.trim();
    } else if (acct.includes('Acct #')) {
      const match = acct.match(/^(.*?)\s*—?\s*Acct #\s*(.*)$/i);
      if (match) {
        if (!bName) bName = match[1].trim();
        acct = match[2].trim();
      }
    }

    if (bName || acct) {
      const label = e.depositAccount && e.depositAccount !== 'Cash on Hand'
        ? e.depositAccount
        : (bName && acct ? `${bName} — ${isEw ? 'Mobile #' : 'Acct #'} ${acct}` : (bName || acct));
      const key = `${bName.toLowerCase()}|||${acct.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        list.push({
          type: isEw ? 'E_WALLET' : 'BANK',
          provider: isEw ? bName : undefined,
          bankName: bName,
          accountNumber: acct,
          label,
        });
      }
    }
  }
  return list;
};
