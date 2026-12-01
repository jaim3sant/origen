-- Los choferes ya tienen usuarios individuales: si hay al menos uno activo y nadie
-- configuró todavía la clave compartida, queda desactivada. El administrador puede
-- volver a habilitarla desde el panel.
INSERT INTO `driver_access_settings` (`id`, `legacy_enabled`)
SELECT 1, 0 WHERE EXISTS (SELECT 1 FROM `driver_accounts` WHERE `status` = 'active')
ON CONFLICT(`id`) DO NOTHING;
