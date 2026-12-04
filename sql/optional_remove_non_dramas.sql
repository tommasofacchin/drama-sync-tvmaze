-- OPTIONAL, run only after the backfill has finished (so every drama has
-- its `type`). Removes shows that are not scripted dramas (variety, talk
-- shows, news...) that the old sync imported.
--
-- Deleting a drama also deletes its episodes, cast links, ratings, reviews
-- and watch status (ON DELETE CASCADE), and unlinks posts. Check first:
--
--   select type, count(*) from drama group by type order by 2 desc;
--   select d.title, d.type, count(r.*) as ratings
--   from drama d left join rating r on r.drama_id = d.id
--   where d.type is not null and d.type <> 'Scripted'
--   group by d.id order by ratings desc;

delete from drama
where type is not null
  and type <> 'Scripted'
  and not exists (select 1 from rating r where r.drama_id = drama.id)
  and not exists (select 1 from review v where v.drama_id = drama.id);
