-- Personalización de textos y beneficios por negocio
ALTER TABLE `Barbershop`
  ADD COLUMN `customTerms` TEXT NULL,
  ADD COLUMN `loyaltyTiers` TEXT NULL,
  ADD COLUMN `allowTransfers` BOOLEAN NOT NULL DEFAULT true;

-- Trazabilidad del nivel de beneficio reclamado
ALTER TABLE `LoyaltyRedemption`
  ADD COLUMN `rewardThreshold` INTEGER NULL,
  ADD COLUMN `rewardLabel` VARCHAR(191) NULL;
