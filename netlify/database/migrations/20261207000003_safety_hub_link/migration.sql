-- Links a Safety project to the Hub project it was copied from (see "Sync projects from the Hub" in Safety, Settings).
ALTER TABLE safety_projects ADD COLUMN hub_ref TEXT;
CREATE UNIQUE INDEX safety_projects_hub_ref_idx ON safety_projects (hub_ref) WHERE hub_ref IS NOT NULL;
