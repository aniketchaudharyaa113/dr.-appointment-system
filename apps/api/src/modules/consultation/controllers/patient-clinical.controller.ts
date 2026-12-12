import { Controller, Get, Param, Inject, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../../identity/guards/jwt-auth.guard';
import { RolesGuard } from '../../identity/guards/roles.guard';
import { Roles } from '../../identity/decorators/roles.decorator';
import { CurrentUser } from '../../identity/decorators/current-user.decorator';
import { ZodValidationPipe } from '../../../common/pipes/zod-validation.pipe';
import { JwtPayload, UuidSchema } from '@medibook/shared';
import { ClinicalService } from '../services/clinical.service';

@ApiTags('Patients')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('patients')
export class PatientClinicalController {
  constructor(
    @Inject(ClinicalService) private readonly clinicalService: ClinicalService,
  ) {}

  @Get('health-passport')
  @ApiOperation({ summary: 'Get longitudinal Health Passport (vitals, lab orders, prescriptions)' })
  async getHealthPassport(@CurrentUser() user: JwtPayload) {
    return this.clinicalService.getHealthPassport(user.sub);
  }

  @Get(':id/clinical-summary')
  @UseGuards(RolesGuard)
  @Roles('DOCTOR', 'ADMIN')
  @ApiOperation({ summary: 'Get patient longitudinal summary for an authorized treating doctor or admin' })
  async getClinicalSummary(
    @Param('id', new ZodValidationPipe(UuidSchema)) patientId: string,
    @CurrentUser() user: JwtPayload,
  ) {
    return this.clinicalService.getAuthorizedPatientSummary(patientId, user.sub, user.role);
  }
}
