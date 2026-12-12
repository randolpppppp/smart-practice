/** Delete only explicitly identified public-feature QA fixtures, in FK-safe phases. */
export async function cleanupPublicFixture(pool,userIds){
 if(!userIds.length)return;
 const db=await pool.getConnection();
 try{
  const [[database]]=await db.query('SELECT DATABASE() name');if(database.name!=='smart_practice')throw Error('Refusing non-project database');
  const placeholders=userIds.map(()=>'?').join(',');
  const [users]=await db.execute(`SELECT id,username FROM users WHERE id IN (${placeholders})`,userIds);
  if(users.some(u=>!/^qa_(pub|public_ui)_[a-z0-9]+_[0-3]$/.test(u.username)))throw Error('Refusing non-fixture user cleanup');
  await db.beginTransaction();
  for(const table of ['public_copy_decisions','public_copies','public_spaces'])await db.execute(`DELETE FROM ${table} WHERE user_id IN (${placeholders})`,userIds);
  // Remove all reviewer FKs before any contributor's master question is removed.
  await db.execute(`DELETE FROM public_revisions WHERE reviewer_id IN (${placeholders})`,userIds);
  const [masters]=await db.execute(`SELECT id FROM public_questions WHERE contributor_id IN (${placeholders})`,userIds);
  for(const master of masters)await db.execute('DELETE FROM public_question_libraries WHERE public_question_id=?',[master.id]);
  await db.execute(`DELETE FROM public_questions WHERE contributor_id IN (${placeholders})`,userIds);
  await db.execute(`DELETE FROM public_submissions WHERE user_id IN (${placeholders})`,userIds);
  await db.execute(`DELETE FROM public_libraries WHERE created_by IN (${placeholders})`,userIds);
  await db.execute(`DELETE FROM public_categories WHERE created_by IN (${placeholders})`,userIds);
  for(const table of ['question_revisions','attempts','mistakes','exams','imports','questions','libraries','sessions'])await db.execute(`DELETE FROM ${table} WHERE user_id IN (${placeholders})`,userIds);
  await db.execute(`DELETE FROM users WHERE id IN (${placeholders})`,userIds);
  await db.commit();
 }catch(error){await db.rollback();throw error;}finally{db.release();}
}
