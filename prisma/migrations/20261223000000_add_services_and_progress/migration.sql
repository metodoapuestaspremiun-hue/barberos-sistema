-- Catálogo de servicios por negocio + contadores independientes por servicio

CREATE TABLE `BarberService` (
  `id` VARCHAR(191) NOT NULL,
  `barbershopId` VARCHAR(191) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `requiredCuts` INTEGER NOT NULL DEFAULT 5,
  `isActive` BOOLEAN NOT NULL DEFAULT true,
  `sortOrder` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX `BarberService_barbershopId_idx`(`barbershopId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `CustomerServiceProgress` (
  `id` VARCHAR(191) NOT NULL,
  `barbershopId` VARCHAR(191) NOT NULL,
  `customerId` VARCHAR(191) NOT NULL,
  `profileId` VARCHAR(191) NOT NULL,
  `serviceId` VARCHAR(191) NOT NULL,
  `cutsCount` INTEGER NOT NULL DEFAULT 0,
  `lastVisitAt` DATETIME(3) NULL,
  UNIQUE INDEX `CustomerServiceProgress_profileId_serviceId_key`(`profileId`, `serviceId`),
  INDEX `CustomerServiceProgress_barbershopId_idx`(`barbershopId`),
  INDEX `CustomerServiceProgress_customerId_idx`(`customerId`),
  INDEX `CustomerServiceProgress_serviceId_idx`(`serviceId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `BarberService`
  ADD CONSTRAINT `BarberService_barbershopId_fkey`
  FOREIGN KEY (`barbershopId`) REFERENCES `Barbershop`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `CustomerServiceProgress`
  ADD CONSTRAINT `CustomerServiceProgress_profileId_fkey`
  FOREIGN KEY (`profileId`) REFERENCES `CustomerProfile`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `CustomerServiceProgress`
  ADD CONSTRAINT `CustomerServiceProgress_serviceId_fkey`
  FOREIGN KEY (`serviceId`) REFERENCES `BarberService`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `BarberVisit`
  ADD COLUMN `serviceId` VARCHAR(191) NULL,
  ADD INDEX `BarberVisit_serviceId_idx`(`serviceId`);

ALTER TABLE `BarberVisit`
  ADD CONSTRAINT `BarberVisit_serviceId_fkey`
  FOREIGN KEY (`serviceId`) REFERENCES `BarberService`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `LoyaltyRedemption`
  ADD COLUMN `serviceId` VARCHAR(191) NULL;

-- Backfill: 1 servicio por defecto para cada negocio existente
INSERT INTO `BarberService` (`id`, `barbershopId`, `name`, `requiredCuts`, `isActive`, `sortOrder`, `createdAt`)
SELECT
  CONCAT('svc_', b.`id`),
  b.`id`,
  CASE
    WHEN UPPER(b.`vertical`) = 'BARBERIA' THEN 'Corte de cabello'
    ELSE 'Servicio general'
  END,
  b.`requiredCuts`,
  1,
  0,
  NOW(3)
FROM `Barbershop` b
WHERE NOT EXISTS (
  SELECT 1 FROM `BarberService` s WHERE s.`barbershopId` = b.`id`
);

-- Backfill: asignar el servicio por defecto a las visitas históricas
UPDATE `BarberVisit` v
JOIN `BarberService` s ON s.`barbershopId` = v.`barbershopId`
SET v.`serviceId` = s.`id`
WHERE v.`serviceId` IS NULL;

-- Backfill: copiar el contador actual de cada perfil al servicio por defecto
INSERT INTO `CustomerServiceProgress` (`id`, `barbershopId`, `customerId`, `profileId`, `serviceId`, `cutsCount`, `lastVisitAt`)
SELECT
  CONCAT('csp_', p.`id`),
  p.`barbershopId`,
  p.`customerId`,
  p.`id`,
  s.`id`,
  CASE WHEN b.`loyaltyMode` = 'BY_ACCOUNT' THEN c.`cutsCount` ELSE p.`cutsCount` END,
  c.`lastVisitAt`
FROM `CustomerProfile` p
JOIN `BarberCustomer` c ON c.`id` = p.`customerId`
JOIN `Barbershop` b ON b.`id` = p.`barbershopId`
JOIN `BarberService` s ON s.`barbershopId` = p.`barbershopId`
WHERE NOT EXISTS (
  SELECT 1 FROM `CustomerServiceProgress` cp
  WHERE cp.`profileId` = p.`id` AND cp.`serviceId` = s.`id`
);
