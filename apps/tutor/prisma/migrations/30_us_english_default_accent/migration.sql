-- New settings rows start on the US English voice. Existing rows keep their accent.
ALTER TABLE "user_settings" ALTER COLUMN "accent" SET DEFAULT 'us';
