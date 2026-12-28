-- Agrega el selector de proveedor de WhatsApp por barbería.
-- Todas las barberías existentes quedan en EVOLUTION por defecto.
ALTER TABLE `Barbershop`
  ADD COLUMN `whatsappProvider` VARCHAR(191) NOT NULL DEFAULT 'EVOLUTION',
  ADD COLUMN `zernioAccountId` VARCHAR(191) NULL;

CREATE INDEX `Barbershop_zernioAccountId_idx` ON `Barbershop`(`zernioAccountId`);

-- Solo Chechebarber se conecta por Zernio en esta fase de pruebas.
UPDATE `Barbershop`
SET
  `whatsappProvider` = 'ZERNIO',
  `zernioAccountId` = '6b32d97b18dee9f67d230f42',
  `connectionStatus` = 'CONNECTED',
  `whatsappConnected` = '593963410409'
WHERE `id` = 'cmrv83o3f000004jsf0m3r6zt';
