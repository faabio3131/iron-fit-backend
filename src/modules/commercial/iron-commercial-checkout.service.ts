import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantProductSubscriptionStatus } from '@prisma/client';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PLAN = /^[A-Z][A-Z0-9_]{1,63}$/;
const optionalDate = (value: unknown): value is string | null | undefined =>
  value == null || (typeof value === 'string' && Number.isFinite(Date.parse(value)));
const optionalStatus = (value: unknown): value is string | null | undefined =>
  value == null || (typeof value === 'string' && /^[a-zA-Z_]{1,40}$/.test(value));

/**
 * The authenticated IRON owner owns the tenant; FM Command owns billing.
 * This adapter never changes local entitlements or creates financial records.
 * Cakto purchase only creates an external hosted-checkout URL for a prepared
 * canonical FM Command invoice. Actual license activation requires signed
 * Cakto webhook -> canonical Command ledger -> authenticated S2S outbox.
 */
@Injectable()
export class IronCommercialCheckoutService {
  constructor(private readonly prisma: PrismaService) {}

  private config() {
    const base = process.env.IRON_FMCC_COMMERCE_URL?.trim();
    const token = process.env.IRON_FMCC_COMMERCE_TOKEN?.trim();
    if (!base || !token || token.length < 32)
      throw new ServiceUnavailableException('Checkout comercial não configurado');
    let url: URL;
    try { url = new URL(base); }
    catch { throw new ServiceUnavailableException('Checkout comercial não configurado'); }
    if (url.protocol !== 'https:' || url.hostname !== 'app.fmcommand.com.br' ||
        url.pathname !== '/api/internal/iron/commerce/checkout' ||
        url.username || url.password || url.search || url.hash) {
      throw new ServiceUnavailableException('Endereco do FM Command não autorizado');
    }
    return { url: url.toString(), token };
  }

  async offers(gymId: string | undefined) {
    if (!gymId || !UUID.test(gymId)) throw new BadRequestException('Academia ativa obrigatória');
    const conf = this.config();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    let response: Response;
    try {
      response = await fetch(conf.url, {
        method: 'GET', redirect: 'error', cache: 'no-store', signal: controller.signal,
        headers: { 'Authorization': 'Bearer ' + conf.token },
      });
    } catch {
      throw new ServiceUnavailableException('Catalogo comercial temporariamente indisponível');
    } finally { clearTimeout(timeout); }
    if (!response.ok) throw new ServiceUnavailableException('Não foi possível consultar os planos comerciais');
    let result: unknown;
    try { result = await response.json(); }
    catch { throw new ServiceUnavailableException('Resposta do catalogo inválida'); }
    if (!result || typeof result !== 'object' || !Array.isArray((result as any).plans))
      throw new ServiceUnavailableException('Resposta do catalogo inválida');
    const plans = (result as { plans: unknown[] }).plans;
    if (plans.length > 30) throw new ServiceUnavailableException('Catalogo comercial excedeu o limite');
    return { plans: plans.map((plan) => {
      if (!plan || typeof plan !== 'object' || Array.isArray(plan))
        throw new ServiceUnavailableException('Plano comercial malformado');
      const p = plan as Record<string, unknown>;
      if (typeof p.planCode !== 'string' || !PLAN.test(p.planCode) ||
          typeof p.name !== 'string' || p.name.length < 2 || p.name.length > 120 ||
          !['monthly', 'yearly'].includes(String(p.interval)) ||
          typeof p.amountMinor !== 'number' || !Number.isSafeInteger(p.amountMinor) ||
          p.amountMinor <= 0 || p.currency !== 'BRL')
        throw new ServiceUnavailableException('Plano comercial malformado');
      return {
        planCode: p.planCode, name: p.name, interval: p.interval,
        amountMinor: p.amountMinor, currency: 'BRL',
      };
    }) };
  }

  /**
   * S2S read-only. The IRON session chooses gymId; the latest canonical
   * subscription identifier is validated by the Command control-plane.
   * No prices, billing or entitlement rights are computed here.
   */
  async readCurrent(gymId: string | undefined) {
    if (!gymId || !UUID.test(gymId)) throw new BadRequestException('Academia ativa obrigatória');
    const subscription = await this.prisma.tenantProductSubscription.findFirst({
      where: { gymId },
      select: { id: true },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (!subscription) throw new ConflictException('Vínculo comercial da academia não encontrado');
    const conf = this.config();
    const target = new URL(conf.url);
    target.pathname = '/api/internal/iron/commerce/subscription';
    target.searchParams.set('gymId', gymId);
    target.searchParams.set('expectedSubscriptionId', subscription.id);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    let response: Response;
    try {
      response = await fetch(target.toString(), {
        method: 'GET', redirect: 'error', cache: 'no-store', signal: controller.signal,
        headers: { Authorization: 'Bearer ' + conf.token },
      });
    } catch {
      throw new ServiceUnavailableException('Consulta comercial do FM Command indisponível');
    } finally { clearTimeout(timeout); }
    if (!response.ok) throw new ServiceUnavailableException('Consulta comercial não autorizada ou indisponível');
    let result: unknown;
    try { result = await response.json(); }
    catch { throw new ServiceUnavailableException('Resposta comercial inválida'); }
    if (!result || typeof result !== 'object' || Array.isArray(result))
      throw new ServiceUnavailableException('Resposta comercial inválida');
    const data = result as Record<string, unknown>;
    if (data.source !== 'FM_COMMAND_CANONICAL' || data.authority !== 'FM_COMMAND' ||
        data.productCode !== 'IRON_FIT_CORE' || data.gymId !== gymId ||
        typeof data.checkedAt !== 'string' || !Array.isArray(data.invoices) ||
        data.invoices.length > 24 || data.settlementConfirmedByThisView !== false ||
        (data.historyTruncated !== undefined && typeof data.historyTruncated !== 'boolean') ||
        !Number.isFinite(Date.parse(data.checkedAt)))
      throw new ServiceUnavailableException('Contrato comercial inesperado');

    let commercialSubscription: {
      planCode: string; planName: string | null; interval: 'monthly' | 'yearly' | null;
      status: string; paidThrough: string | null;
      nextPaymentAt: string | null; scheduleObservedAt: string | null; caktoManagementAvailable: boolean;
    } | null = null;
    if (data.subscription !== null) {
      if (!data.subscription || typeof data.subscription !== 'object' || Array.isArray(data.subscription))
        throw new ServiceUnavailableException('Contrato de assinatura inválido');
      const item = data.subscription as Record<string, unknown>;
      if (typeof item.planCode !== 'string' || !PLAN.test(item.planCode) ||
          typeof item.status !== 'string' || item.status.length > 40 ||
          item.paidThrough === undefined || !optionalDate(item.paidThrough) ||
          !optionalDate(item.nextPaymentAt) || !optionalDate(item.scheduleObservedAt) ||
          (item.nextPaymentAt != null && item.scheduleObservedAt == null) ||
          (item.caktoManagementAvailable != null && typeof item.caktoManagementAvailable !== 'boolean') ||
          (item.planName != null && (typeof item.planName !== 'string' || item.planName.length > 120)) ||
          (item.interval != null && item.interval !== 'monthly' && item.interval !== 'yearly'))
        throw new ServiceUnavailableException('Contrato de assinatura inválido');
      commercialSubscription = {
        planCode: item.planCode,
        planName: typeof item.planName === 'string' ? item.planName : null,
        interval: item.interval === 'monthly' || item.interval === 'yearly' ? item.interval : null,
        status: item.status,
        paidThrough: item.paidThrough as string | null,
        nextPaymentAt: item.nextPaymentAt ?? null,
        scheduleObservedAt: item.scheduleObservedAt ?? null,
        caktoManagementAvailable: item.caktoManagementAvailable === true,
      };
    }
    const invoices = data.invoices.map((raw) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        throw new ServiceUnavailableException('Contrato de faturas inválido');
      const item = raw as Record<string, unknown>;
      if (typeof item.status !== 'string' || item.status.length > 40 ||
          typeof item.amountMinor !== 'number' || !Number.isSafeInteger(item.amountMinor) ||
          item.amountMinor <= 0 || item.currency !== 'BRL' ||
          item.periodEnd === undefined || !optionalDate(item.periodEnd) ||
          !optionalDate(item.createdAt) || !optionalDate(item.paymentRecordedAt) ||
          !optionalStatus(item.recordedPaymentStatus) ||
          (item.receiptReference != null && (typeof item.receiptReference !== 'string' || !UUID.test(item.receiptReference) ||
            item.status !== 'paid' || item.recordedPaymentStatus !== 'received')))
        throw new ServiceUnavailableException('Contrato de faturas inválido');
      return {
        status: item.status, amountMinor: item.amountMinor, currency: 'BRL' as const,
        periodEnd: item.periodEnd as string | null,
        createdAt: item.createdAt ?? null,
        paymentRecordedAt: item.paymentRecordedAt ?? null,
        recordedPaymentStatus: item.recordedPaymentStatus ?? null,
        receiptReference: typeof item.receiptReference === 'string' ? item.receiptReference : null,
      };
    });
    return {
      source: 'FM_COMMAND_CANONICAL' as const,
      authority: 'FM_COMMAND' as const,
      checkedAt: data.checkedAt,
      subscription: commercialSubscription,
      invoices,
      historyTruncated: typeof data.historyTruncated === 'boolean' ? data.historyTruncated : null,
      settlementConfirmedByThisView: false as const,
    };
  }

  /** Re-send the provider's original payment confirmation, not a fiscal
   * document or local charge. Identity and invoice scope are checked again by
   * Command; the browser never supplies a recipient/provider order ID. */
  async resendReceipt(gymId: string | undefined, actorId: string | undefined, invoiceId: string, requestId: string) {
    if (!gymId || !actorId || ![gymId,actorId,invoiceId,requestId].every(value=>typeof value==='string' && UUID.test(value)))
      throw new BadRequestException('Identificação comercial inválida');
    const current=await this.prisma.tenantProductSubscription.findFirst({
      where:{gymId},select:{id:true},orderBy:{effectiveFrom:'desc'},
    });
    if(!current) throw new ConflictException('Vínculo comercial da academia não encontrado');
    const conf=this.config();
    const target=new URL(conf.url);
    target.pathname='/api/internal/iron/commerce/receipt';
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),22_000);
    try{
      const response=await fetch(target.toString(),{
        method:'POST',redirect:'error',cache:'no-store',signal:controller.signal,
        headers:{Authorization:'Bearer '+conf.token,'Content-Type':'application/json','X-Correlation-ID':requestId},
        body:JSON.stringify({gymId,expectedSubscriptionId:current.id,invoiceId,actorId,requestId}),
      });
      if(response.status===429) throw new HttpException('Aguarde antes de solicitar outro envio de comprovante',HttpStatus.TOO_MANY_REQUESTS);
      if(!response.ok) throw new ServiceUnavailableException('Reenvio não confirmado pelo provedor');
      const result:unknown=await response.json();
      if(!result||typeof result!=='object'||Array.isArray(result)) throw new Error('invalid');
      const row=result as Record<string,unknown>;
      if(row.productCode!=='IRON_FIT_CORE'||row.provider!=='CAKTO'||row.status!=='EMAIL_RESEND_ACCEPTED'||
        row.deliveryConfirmed!==false) throw new Error('invalid');
      return {provider:'CAKTO' as const,status:'EMAIL_RESEND_ACCEPTED' as const,deliveryConfirmed:false as const};
    }catch(error){
      if(error instanceof HttpException) throw error;
      throw new ServiceUnavailableException('Reenvio não confirmado; aguarde e confira sua caixa de entrada');
    }finally{clearTimeout(timer);}
  }

  async planChange(gymId: string, actorId: string, targetPlanCode: string, termsHash?: string) {
    if (!UUID.test(gymId) || !UUID.test(actorId) || !PLAN.test(targetPlanCode) ||
        (termsHash !== undefined && !/^[0-9a-f]{64}$/.test(termsHash)))
      throw new BadRequestException('Dados da troca inválidos');
    const subscription = await this.prisma.tenantProductSubscription.findFirst({
      where: { gymId }, select: { id: true, status: true }, orderBy: { effectiveFrom: 'desc' },
    });
    if (subscription?.status !== TenantProductSubscriptionStatus.ACTIVE)
      throw new ConflictException('A troca exige uma assinatura ativa');
    const conf = this.config();
    const url = new URL('/api/internal/iron/commerce/plan-change', conf.url);
    try {
      const response = await fetch(url, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30000),
        headers: { authorization: 'Bearer ' + conf.token, 'content-type': 'application/json' },
        body: JSON.stringify({ gymId, actorId, targetPlanCode, expectedSubscriptionId: subscription.id, termsHash }),
      });
      if (response.status === 409) throw new ConflictException('Condições alteradas ou troca já solicitada. Consulte novamente.');
      if (!response.ok) throw new Error('unavailable');
      const row = await response.json();
      if (row?.gymId !== gymId || row.targetPlanCode !== targetPlanCode ||
          !Number.isSafeInteger(row.amountDueNowMinor) || row.amountDueNowMinor < 0 ||
          !Number.isSafeInteger(row.renewalMinor) || row.renewalMinor <= 0 ||
          !['monthly','yearly'].includes(row.interval) || !optionalDate(row.renewalAt) ||
          row.effectiveOn !== (row.amountDueNowMinor > 0 ? 'DIFFERENCE_PAYMENT_CONFIRMED' : 'NEXT_RENEWAL') ||
          typeof row.termsHash !== 'string' || !/^[0-9a-f]{64}$/.test(row.termsHash) ||
          (termsHash && (row.termsHash !== termsHash || !UUID.test(row.requestId) || !['awaiting_authorization', 'awaiting_difference', 'renewal_scheduled', 'awaiting_renewal', 'awaiting_late_settlement', 'reconciliation_required', 'completed', 'expired'].includes(row.status))))
        throw new Error('invalid');
      return { targetPlanCode, amountDueNowMinor: row.amountDueNowMinor, renewalMinor: row.renewalMinor,
        interval: row.interval, effectiveOn: row.effectiveOn, renewalAt: row.renewalAt ?? null, termsHash: row.termsHash,
        ...(termsHash ? { requestId: row.requestId, status: row.status } : {}) };
    } catch (error) {
      if (error instanceof ConflictException) throw error;
      throw new ServiceUnavailableException('Troca de plano temporariamente indisponível');
    }
  }

  async prepare(gymId: string | undefined, planCode: string, requestId: string) {
    if (!gymId || !UUID.test(gymId)) throw new BadRequestException('Academia ativa obrigatória');
    if (!PLAN.test(planCode) || !UUID.test(requestId))
      throw new BadRequestException('Plano ou chave de requisição inválida');

    // Choose the canonical latest entitlement record, never an older ACTIVE row.
    // An expired trial may be SUSPENDED, but a fraud/admin/billing suspension is
    // not enough to authorize a new invoice. Audit provenance must prove that
    // the last subscription change was the canonical trial-expiration event.
    const current = await this.prisma.tenantProductSubscription.findFirst({
      where: { gymId },
      select: { id: true, status: true, effectiveUntil: true },
      orderBy: { effectiveFrom: 'desc' },
    });
    if (!current) throw new ConflictException('Vínculo comercial da academia não encontrado');
    if (current.status !== TenantProductSubscriptionStatus.ACTIVE) {
      if (current.status !== TenantProductSubscriptionStatus.SUSPENDED ||
          !current.effectiveUntil || current.effectiveUntil.getTime() > Date.now())
        throw new ConflictException('Assinatura não elegível para contratação direta');
      const trial = await this.prisma.commercialTrialProvisioning.findFirst({
        where: { gymId, subscriptionId: current.id, trialEndsAt: { lte: new Date() } },
        select: { subscriptionId: true },
      });
      const lastAudit = await this.prisma.auditLog.findFirst({
        where: { gymId, entity: 'TenantProductSubscription', entityId: current.id },
        orderBy: { createdAt: 'desc' },
        select: { action: true },
      });
      if (!trial || lastAudit?.action !== 'COMMERCIAL_TRIAL_EXPIRED')
        throw new ConflictException('Suspensão sem prova de expiração de trial autorizada');
    }
    const conf = this.config();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    let response: Response;
    try {
      response = await fetch(conf.url, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal: controller.signal,
        headers: {
          'Authorization': 'Bearer ' + conf.token,
          'Content-Type': 'application/json',
          'X-Correlation-ID': requestId,
        },
        body: JSON.stringify({
          gymId, expectedSubscriptionId: current.id, planCode, idempotencyKey: requestId,
        }),
      });
    } catch {
      throw new ServiceUnavailableException('FM Command indisponível para contratar');
    } finally { clearTimeout(timeout); }
    if (!response.ok) {
      throw new ServiceUnavailableException('Não foi possível preparar o checkout na autoridade comercial');
    }
    let result: unknown;
    try { result = await response.json(); }
    catch { throw new ServiceUnavailableException('Resposta de checkout inválida'); }
    if (!result || typeof result !== 'object' || Array.isArray(result))
      throw new ServiceUnavailableException('Resposta de checkout inválida');
    const data = result as Record<string, unknown>;
    if (data.productCode !== 'IRON_FIT_CORE' || typeof data.invoiceId !== 'string' ||
        !UUID.test(data.invoiceId) || typeof data.checkoutUrl !== 'string') {
      throw new ServiceUnavailableException('FM Command retornou checkout sem fatura');
    }
    let checkout: URL;
    try { checkout = new URL(data.checkoutUrl); }
    catch { throw new ServiceUnavailableException('Checkout comercial inválido'); }
    if (checkout.protocol !== 'https:' || checkout.hostname !== 'pay.cakto.com.br' ||
        checkout.username || checkout.password || checkout.hash ||
        checkout.searchParams.get('sck') !== data.invoiceId) {
      throw new ServiceUnavailableException('Checkout sem referência canonica de fatura');
    }
    return {
      checkoutUrl: checkout.toString(),
      provider: 'CAKTO',
      productCode: 'IRON_FIT_CORE',
      pendingConfirmation: true,
    };
  }
}
