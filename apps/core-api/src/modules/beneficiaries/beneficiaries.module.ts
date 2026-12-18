import { Body, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsString } from 'class-validator';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { RequirePermissions } from '../../common/auth.guard';
import { BankingIntegrationModule, BankingIntegrationService } from '../banking-integration/banking-integration.module';

class CreateBeneficiaryDto {
  @IsString()
  customerId!: string;

  @IsString()
  name!: string;

  @IsString()
  accountIdentifier!: string;

  @IsString()
  bankOrProvider!: string;

  @IsString()
  beneficiaryType!: string;

  @IsString()
  currency!: string;
}

class VerifyBeneficiaryDto {
  @IsString()
  accountIdentifier!: string;

  @IsString()
  bankOrProvider!: string;

  @IsString()
  beneficiaryType!: string;
}

@Injectable()
export class BeneficiariesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly bankingIntegration: BankingIntegrationService,
    private readonly audit: AuditService,
  ) {}

  async create(tenantId: string, dto: CreateBeneficiaryDto, actorUserId?: string) {
    const customer = await this.prisma.customer.findFirst({ where: { id: dto.customerId, tenantId } });
    if (!customer) throw new NotFoundException('Customer not found in tenant');

    const provider = await this.bankingIntegration.resolveProvider(tenantId);
    const verification = await provider.verifyBeneficiary({
      tenantId,
      accountIdentifier: dto.accountIdentifier,
      bankOrProvider: dto.bankOrProvider,
      beneficiaryType: dto.beneficiaryType,
    });

    const beneficiary = await this.prisma.beneficiary.create({
      data: {
        tenantId,
        customerId: dto.customerId,
        name: dto.name,
        accountIdentifier: dto.accountIdentifier,
        bankOrProvider: dto.bankOrProvider,
        beneficiaryType: dto.beneficiaryType,
        currency: dto.currency,
        isVerified: verification.verified,
        verificationRef: verification.verificationRef,
        verifiedAt: verification.verified ? new Date() : null,
      },
    });

    await this.audit.log({
      tenantId,
      actorUserId,
      actorType: 'USER',
      action: 'BENEFICIARY_CREATED',
      resourceType: 'Beneficiary',
      resourceId: beneficiary.id,
      details: { verified: verification.verified, bankOrProvider: dto.bankOrProvider },
    });

    return beneficiary;
  }

  async list(tenantId: string, customerId?: string) {
    return this.prisma.beneficiary.findMany({
      where: { tenantId, ...(customerId ? { customerId } : {}) },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getById(tenantId: string, id: string) {
    const b = await this.prisma.beneficiary.findFirst({ where: { id, tenantId } });
    if (!b) throw new NotFoundException('Beneficiary not found in tenant');
    return b;
  }

  async verify(tenantId: string, dto: VerifyBeneficiaryDto) {
    const provider = await this.bankingIntegration.resolveProvider(tenantId);
    return provider.verifyBeneficiary({ tenantId, ...dto });
  }

  async remove(tenantId: string, id: string, actorUserId?: string) {
    const existing = await this.getById(tenantId, id);
    await this.prisma.beneficiary.delete({ where: { id: existing.id } });
    await this.audit.log({
      tenantId,
      actorUserId,
      actorType: 'USER',
      action: 'BENEFICIARY_DELETED',
      resourceType: 'Beneficiary',
      resourceId: id,
    });
    return { deleted: true, id };
  }
}

@ApiTags('Beneficiaries API')
@ApiBearerAuth()
@Controller('api/v1/beneficiaries')
export class BeneficiariesController {
  constructor(private readonly service: BeneficiariesService) {}

  @Post()
  @RequirePermissions('beneficiaries:manage')
  @ApiOperation({ summary: 'Register and verify a beneficiary' })
  create(@Req() req: any, @Body() dto: CreateBeneficiaryDto) {
    return this.service.create(req.louiaiContext.tenantId, dto, req.louiaiContext.userId);
  }

  @Get()
  @RequirePermissions('beneficiaries:manage')
  list(@Req() req: any, @Query('customerId') customerId?: string) {
    return this.service.list(req.louiaiContext.tenantId, customerId);
  }

  @Get(':id')
  @RequirePermissions('beneficiaries:manage')
  getOne(@Req() req: any, @Param('id') id: string) {
    return this.service.getById(req.louiaiContext.tenantId, id);
  }

  @Post('verify')
  @RequirePermissions('beneficiaries:manage')
  @ApiOperation({ summary: 'Verify beneficiary account details against institution adapter' })
  verify(@Req() req: any, @Body() dto: VerifyBeneficiaryDto) {
    return this.service.verify(req.louiaiContext.tenantId, dto);
  }

  @Delete(':id')
  @RequirePermissions('beneficiaries:manage')
  remove(@Req() req: any, @Param('id') id: string) {
    return this.service.remove(req.louiaiContext.tenantId, id, req.louiaiContext.userId);
  }
}

@Module({
  imports: [BankingIntegrationModule],
  controllers: [BeneficiariesController],
  providers: [BeneficiariesService],
  exports: [BeneficiariesService],
})
export class BeneficiariesModule {}
