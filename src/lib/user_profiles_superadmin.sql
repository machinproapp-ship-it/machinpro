-- Superadmin flag (MachinPro owner). Ejecutar en Supabase SQL Editor.
alter table user_profiles add column if not exists is_superadmin boolean default false;

-- IMPORTANTE: admin@machinpro.com NO es super admin (la usan las pruebas y Muse).
-- El super admin es una cuenta aparte, solo de Oscar, sin empresa y con verificación en dos pasos.
-- update user_profiles set is_superadmin = true where id = '<uuid de esa cuenta>';
