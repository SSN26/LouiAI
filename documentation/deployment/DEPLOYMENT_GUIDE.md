# LouiAI — Deployment, Environments & Disaster Recovery Guide

## 1. Environments

1. **Local Development (`local`):** `docker-compose.yml` / `docker-compose.dev.yml` (PostgreSQL 16, Redis 7, Kong 3.8 DB-less declarative, Core API, Web Portal, Prometheus, Grafana, OTel Collector).
2. **Testing / CI (`test`):** Ephemeral Postgres + Redis + automated unit, integration, multi-tenant isolation, security, and E2E tests.
3. **UAT (`uat`):** `docker-compose.uat.yml` with sandbox banking providers, staging TLS, and institution pilot accounts.
4. **Production (`production`):** Kubernetes + Helm chart (`infrastructure/helm/louiai`), HPA, PodDisruptionBudgets, NetworkPolicies, external managed PostgreSQL (Multi-AZ), Redis Sentinel/Cluster, Kong Ingress with mTLS, Vault/KMS secret injection, and NVIDIA GPU node pool for NIM/Riva.

## 2. Database Migrations & Seeds

```bash
cd LouiAI
npm run db:generate
npm run db:migrate
npm run db:seed
```

## 3. Backup & Disaster Recovery

- **PostgreSQL:** Continuous WAL archiving + encrypted daily `pg_dump` (`infrastructure/docker/scripts/backup-postgres.sh`) with RPO <= 5 minutes and RTO <= 30 minutes.
- **Redis:** AOF persistence (`appendonly yes`) for idempotency & distributed lock durability.
- **Key Rotation:** Rotate `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, and `ENCRYPTION_MASTER_KEY` versioned keys via KMS without invalidating active encrypted rows (key-version prefixing).
