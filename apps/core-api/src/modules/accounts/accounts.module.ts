import { Controller, Get, Injectable, Module, NotFoundException, Param, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../../common/prisma.service';
import { RequirePermissions } from '../../common/auth.guard';
import { BankingIntegrationModule, BankingIntegrationService } from '../banking-integration/banking-integration.module';

@Injectable()
export class AccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bankingIntegration: BankingIntegrationService,
  ) {}

  async listAccounts(tenantId: string, customerId?: string) {
    const accounts = await this.prisma.customerAccount.findMany({
      where: { tenantId, ...(customerId ? { customerId } : {}) },
      include: { customer: { select: { id: true, externalCustomerId: true, fullName: true, kycTier: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return { tenantId, count: accounts.length, accounts };
  }

  async getAccount(tenantId: string, accountId: string) {
    const acc = await this.prisma.customerAccount.findFirst({
      where: { tenantId, OR: [{ id: accountId }, { externalAccountId: accountId }] },
      include: { customer: { select: { id: true, externalCustomerId: true, fullName: true } } },
    });
    if (!acc) throw new NotFoundException('Account not found in tenant');
    return acc;
  }

  async getBalance(tenantId: string, accountId: string) {
    const acc = await this.getAccount(tenantId, accountId);
    const provider = await this.bankingIntegration.resolveProvider(tenantId);
    const liveBalance = await provider.getBalance(tenantId, acc.externalAccountId);
    return {
      accountId: acc.id,
      externalAccountId: acc.externalAccountId,
      accountNumberMasked: acc.accountNumberMasked,
      accountName: acc.accountName,
      providerCode: provider.providerCode,
      isSandboxProvider: provider.isSandbox,
      ...liveBalance,
    };
  }

  async getTransactions(tenantId: string, accountId: string, limit = 25, fromDate?: string, toDate?: string) {
    const acc = await this.getAccount(tenantId, accountId);
    const provider = await this.bankingIntegration.resolveProvider(tenantId);
    const transactions = await provider.getTransactions(tenantId, acc.externalAccountId, {
      limit,
      fromDate,
      toDate,
    });
    return {
      accountId: acc.id,
      externalAccountId: acc.externalAccountId,
      currency: acc.currency,
      isSandboxProvider: provider.isSandbox,
      transactions,
    };
  }

  async generateStatement(tenantId: string, accountId: string, fromDate?: string, toDate?: string) {
    const acc = await this.getAccount(tenantId, accountId);
    const provider = await this.bankingIntegration.resolveProvider(tenantId);
    const to = toDate || new Date().toISOString();
    const from = fromDate || new Date(Date.now() - 30 * 86400_000).toISOString();
    const statement = await provider.generateStatement(tenantId, acc.externalAccountId, from, to);
    return {
      ...statement,
      accountId: acc.id,
      externalAccountId: acc.externalAccountId,
      accountName: acc.accountName,
      accountNumberMasked: acc.accountNumberMasked,
      isSandboxProvider: provider.isSandbox,
    };
  }
}

@ApiTags('Account Intelligence API')
@ApiBearerAuth()
@Controller('api/v1/accounts')
export class AccountsController {
  constructor(private readonly accountsService: AccountsService) {}

  @Get()
  @RequirePermissions('accounts:read')
  @ApiOperation({ summary: 'List tenant customer accounts' })
  list(@Req() req: any, @Query('customerId') customerId?: string) {
    return this.accountsService.listAccounts(req.louiaiContext.tenantId, customerId);
  }

  @Get(':id')
  @RequirePermissions('accounts:read')
  @ApiOperation({ summary: 'Get account metadata and status' })
  getOne(@Req() req: any, @Param('id') id: string) {
    return this.accountsService.getAccount(req.louiaiContext.tenantId, id);
  }

  @Get(':id/balance')
  @RequirePermissions('accounts:read')
  @ApiOperation({ summary: 'Retrieve authoritative available and ledger balance from institution provider' })
  getBalance(@Req() req: any, @Param('id') id: string) {
    return this.accountsService.getBalance(req.louiaiContext.tenantId, id);
  }

  @Get(':id/transactions')
  @RequirePermissions('accounts:read')
  @ApiOperation({ summary: 'Retrieve transaction history for an account' })
  getTransactions(
    @Req() req: any,
    @Param('id') id: string,
    @Query('limit') limit?: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.accountsService.getTransactions(
      req.louiaiContext.tenantId,
      id,
      limit ? Number(limit) : 25,
      from,
      to,
    );
  }

  @Get(':id/statement')
  @RequirePermissions('accounts:read')
  @ApiOperation({ summary: 'Generate multi-currency account statement' })
  statement(
    @Req() req: any,
    @Param('id') id: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.accountsService.generateStatement(req.louiaiContext.tenantId, id, from, to);
  }
}

@Module({
  imports: [BankingIntegrationModule],
  controllers: [AccountsController],
  providers: [AccountsService],
  exports: [AccountsService],
})
export class AccountsModule {}
