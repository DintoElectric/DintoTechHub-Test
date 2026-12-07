-- Dropdown lists, seeded from the current system's tags plus common electrical-contractor items. Editable in Settings.

INSERT INTO safety_list_items (list, name, sort) VALUES
  ('violation_category', 'Energy Control', 0),
  ('violation_category', 'Electrical Contact', 10),
  ('violation_category', 'Material Handling', 20),
  ('violation_category', 'Struck By', 30),
  ('violation_category', 'Fall at Same Elevation', 40),
  ('violation_category', 'Outage', 50),
  ('violation_category', 'Fall from Height', 60),
  ('violation_category', 'Caught Between', 70),
  ('violation_category', 'GFCI Protection', 80),
  ('violation_category', 'Walking / Working Surfaces', 90),
  ('violation_category', 'PPE', 100),
  ('violation_category', 'Ladders', 110),
  ('violation_category', 'Housekeeping', 120),
  ('violation_category', 'Tools & Equipment', 130),
  ('violation_category', 'Fire Prevention', 140),
  ('violation_category', 'Hot Work', 150),
  ('violation_category', 'Other', 160);

INSERT INTO safety_list_items (list, name, sort) VALUES
  ('injury_type', 'Injury', 0),
  ('injury_type', 'Skin disorder', 10),
  ('injury_type', 'Respiratory condition', 20),
  ('injury_type', 'Poisoning', 30),
  ('injury_type', 'Hearing loss', 40),
  ('injury_type', 'All other illnesses', 50);

INSERT INTO safety_list_items (list, name, sort) VALUES
  ('injury_description', 'Laceration', 0),
  ('injury_description', 'Puncture', 10),
  ('injury_description', 'Fracture', 20),
  ('injury_description', 'Sprain / strain', 30),
  ('injury_description', 'Contusion / bruise', 40),
  ('injury_description', 'Abrasion', 50),
  ('injury_description', 'Burn', 60),
  ('injury_description', 'Electric shock', 70),
  ('injury_description', 'Foreign body in eye', 80),
  ('injury_description', 'Hernia', 90),
  ('injury_description', 'Amputation', 100),
  ('injury_description', 'Concussion', 110),
  ('injury_description', 'Hearing loss', 120),
  ('injury_description', 'Heat illness', 130),
  ('injury_description', 'Other', 140);

INSERT INTO safety_list_items (list, name, sort) VALUES
  ('body_part', 'Head', 0),
  ('body_part', 'Eye', 10),
  ('body_part', 'Face', 20),
  ('body_part', 'Neck', 30),
  ('body_part', 'Shoulder', 40),
  ('body_part', 'Upper arm', 50),
  ('body_part', 'Elbow', 60),
  ('body_part', 'Forearm', 70),
  ('body_part', 'Wrist', 80),
  ('body_part', 'Hand', 90),
  ('body_part', 'Finger', 100),
  ('body_part', 'Back', 110),
  ('body_part', 'Chest', 120),
  ('body_part', 'Abdomen', 130),
  ('body_part', 'Hip', 140),
  ('body_part', 'Thigh', 150),
  ('body_part', 'Knee', 160),
  ('body_part', 'Lower leg', 170),
  ('body_part', 'Ankle', 180),
  ('body_part', 'Foot', 190),
  ('body_part', 'Toe', 200),
  ('body_part', 'Multiple parts', 210),
  ('body_part', 'Internal', 220);

INSERT INTO safety_list_items (list, name, sort) VALUES
  ('accident_type', 'Struck by object', 0),
  ('accident_type', 'Struck against object', 10),
  ('accident_type', 'Caught in / between', 20),
  ('accident_type', 'Fall on same level', 30),
  ('accident_type', 'Fall to lower level', 40),
  ('accident_type', 'Overexertion', 50),
  ('accident_type', 'Contact with electricity', 60),
  ('accident_type', 'Contact with temperature extreme', 70),
  ('accident_type', 'Exposure to chemical', 80),
  ('accident_type', 'Vehicle incident', 90),
  ('accident_type', 'Other', 100);

INSERT INTO safety_list_items (list, name, sort) VALUES
  ('injury_source', 'Hand tool', 0),
  ('injury_source', 'Power tool', 10),
  ('injury_source', 'Ladder', 20),
  ('injury_source', 'Scaffold / lift', 30),
  ('injury_source', 'Material / supplies', 40),
  ('injury_source', 'Machinery', 50),
  ('injury_source', 'Electrical equipment', 60),
  ('injury_source', 'Vehicle', 70),
  ('injury_source', 'Floor / walking surface', 80),
  ('injury_source', 'Chemical', 90),
  ('injury_source', 'Other', 100);

INSERT INTO safety_list_items (list, name, sort) VALUES
  ('transport_issue', 'Late delivery', 0),
  ('transport_issue', 'Damaged goods', 10),
  ('transport_issue', 'Wrong materials', 20),
  ('transport_issue', 'Missed pickup', 30),
  ('transport_issue', 'Unloading problem', 40),
  ('transport_issue', 'Other', 50);

INSERT INTO safety_list_items (list, name, sort) VALUES
  ('other_type', 'Utility strike', 0),
  ('other_type', 'Theft / vandalism', 10),
  ('other_type', 'Environmental', 20),
  ('other_type', 'Fire', 30),
  ('other_type', 'Weather event', 40),
  ('other_type', 'Other', 50);
