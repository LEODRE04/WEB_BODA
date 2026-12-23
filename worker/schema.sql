-- Una fila por celular (id = uuid que retos.js guarda en localStorage).
CREATE TABLE IF NOT EXISTS invitados (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  retos TEXT NOT NULL DEFAULT '[]',   -- ids de retos asignados, en orden
  creado TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS archivos (
  id TEXT PRIMARY KEY,
  invitado TEXT NOT NULL,
  reto TEXT NOT NULL,                  -- id del reto o "libre"
  clave TEXT NOT NULL,                 -- key en R2
  tipo TEXT NOT NULL,                  -- foto | video
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  estado TEXT NOT NULL DEFAULT 'subiendo', -- subiendo | listo
  miniatura TEXT,                      -- key en R2 de la miniatura (fotos), o NULL
  oculto INTEGER NOT NULL DEFAULT 0,   -- 1 = los novios la sacaron de la galería pública
  creado TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS archivos_invitado ON archivos (invitado);
CREATE INDEX IF NOT EXISTS archivos_creado ON archivos (creado);
