import { Injectable } from '@nestjs/common';

/**
 * ViewModel Presenter (MVC Presentation Layer) for Admin portal endpoints.
 */
@Injectable()
export class AdminPresenter {
  presentLedgerEntries(entries: any[]) {
    return entries.map((e) => ({
      id: e.id,
      transactionId: e.transactionId,
      reference: e.payment?.appointment?.bookingRef || e.transactionId.slice(0, 8),
      description: e.description || `${e.accountType} ${e.entryType}`,
      accountType: e.accountType,
      entryType: e.entryType,
      amountPaise: e.amountPaise,
      createdAt: e.createdAt.toISOString(),
    }));
  }

  presentAuditLogs(logs: any[]) {
    return logs.map((l) => ({
      id: l.id,
      action: l.action,
      resource: `${l.resource}${l.resourceId ? `: ${l.resourceId.slice(0, 8)}` : ''}`,
      actor: l.user ? `${l.user.name} (${l.user.role})` : 'System Worker',
      ip: l.ipAddress || '127.0.0.1',
      details: l.details,
      createdAt: l.createdAt.toISOString(),
    }));
  }
}
