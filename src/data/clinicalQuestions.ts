/**
 * Exam-style questions: a finding comes first and the student names the structure.
 *
 * Every question rests on one clinical fact that is already on the site. `fact` holds the first words
 * of that fact, and the quiz shows the whole fact, with its sources, as the explanation. A unit test
 * fails if a fact is reworded or removed, so a question can never outlive its evidence.
 *
 * Wrong answers are chosen by hand. Leave out anything that could also cause the finding: parents and
 * branches of the answer, and structures that textbooks give as a second cause.
 */
export interface ClinicalQuestion {
  /** Concept id of the structure to name. One question per concept. */
  readonly answer: string;
  /** First words of the clinical fact that proves the answer. */
  readonly fact: string;
  readonly prompt: string;
  /** Concept ids of the wrong answers. */
  readonly wrong: readonly [string, string, string];
  /** Set only when the finding belongs to one side of the body. */
  readonly side?: 'left' | 'right';
}

const q = (answer: string, fact: string, prompt: string, wrong: readonly [string, string, string], side?: 'left' | 'right'): ClinicalQuestion =>
  side ? { answer, fact, prompt, wrong, side } : { answer, fact, prompt, wrong };

export const CLINICAL_QUESTIONS: readonly ClinicalQuestion[] = [
  // Nerves of the arm
  q('axillary_nerve', 'The nerve injured most often in shoulder dislocation', 'After a shoulder dislocation, a patient has weak shoulder abduction and numbness over the outer shoulder. Which nerve is injured?', ['musculocutaneous_nerve', 'ulnar_nerve', 'long_thoracic_nerve']),
  q('radial_nerve', 'Axillary compression', 'A patient has wrist drop, cannot extend the elbow and has lost the triceps reflex. Which nerve is injured?', ['median_nerve', 'ulnar_nerve', 'musculocutaneous_nerve']),
  q('posterior_interosseous_nerve', 'Injury produces finger and thumb', 'A patient cannot extend the fingers at the knuckles, but can still extend the wrist and has no numbness. Which nerve is injured?', ['anterior_interosseous_nerve', 'superficial_branch_of_radial_nerve', 'ulnar_nerve']),
  q('ulnar_nerve', 'Weakness of the ulnar-innervated', 'When pinching a sheet of paper, a patient bends the tip of the thumb to hold it (Froment sign). Which nerve is weak?', ['median_nerve', 'radial_nerve', 'anterior_interosseous_nerve']),
  q('median_nerve', 'Compression beneath the flexor retinaculum', 'Which nerve is compressed in carpal tunnel syndrome?', ['ulnar_nerve', 'radial_nerve', 'musculocutaneous_nerve']),
  q('anterior_interosseous_nerve', 'Anterior interosseous nerve (Kiloh', 'A patient cannot make an “OK” sign with the thumb and index finger, but has no numbness. Which nerve is affected?', ['posterior_interosseous_nerve', 'ulnar_nerve', 'superficial_branch_of_radial_nerve']),
  q('musculocutaneous_nerve', 'Injury weakens elbow flexion', 'A patient has weak elbow flexion, weak forearm supination and numbness over the outer forearm. Which nerve is injured?', ['median_nerve', 'axillary_nerve', 'ulnar_nerve']),
  q('long_thoracic_nerve', 'Vulnerable along its long superficial', 'After lymph nodes are removed from the armpit, the scapula wings out when the patient pushes against a wall. Which nerve was injured?', ['thoracodorsal_nerve', 'medial_pectoral_nerve', 'axillary_nerve']),
  q('accessory_nerve', 'Injury weakens shoulder shrugging', 'A patient has a drooping shoulder and weak shrugging, and struggles to raise the arm above the horizontal. Which nerve is injured?', ['axillary_nerve', 'suprascapular_nerve', 'thoracodorsal_nerve']),
  q('suprascapular_nerve', 'Compression at the suprascapular notch', 'The supraspinatus and infraspinatus are wasted, and external rotation of the arm is weak. Which nerve is compressed?', ['axillary_nerve', 'dorsal_scapular_nerve', 'long_thoracic_nerve']),
  q('thoracodorsal_nerve', 'At risk during axillary lymph node dissection', 'After surgery in the armpit, a patient has trouble pushing up from a chair, because extending and adducting the arm is weak. Which nerve was injured?', ['long_thoracic_nerve', 'suprascapular_nerve', 'musculocutaneous_nerve']),

  // Nerves of the leg and pelvis
  q('common_fibular_nerve', 'Injury impairs ankle dorsiflexion', 'A patient has foot drop, weak eversion of the foot and numbness over the top of the foot. Which nerve is injured?', ['tibial_nerve', 'femoral_nerve', 'obturator_nerve']),
  q('deep_fibular_nerve', 'Proximal injury or acute anterior', 'A patient with anterior compartment syndrome has foot drop and numbness only in the web space between the first two toes. Which nerve is affected?', ['superficial_fibular_nerve', 'sural_nerve', 'tibial_nerve']),
  q('tibial_nerve', 'Distal compression behind the medial malleolus', 'A patient has burning pain and tingling in the sole. Tapping behind the medial malleolus brings on the symptoms. Which nerve is compressed?', ['deep_fibular_nerve', 'superficial_fibular_nerve', 'femoral_nerve']),
  q('femoral_nerve', 'Femoral neuropathy produces', 'A patient has weak knee extension, a reduced patellar reflex and numbness over the front of the thigh. Which nerve is affected?', ['obturator_nerve', 'tibial_nerve', 'superior_gluteal_nerve']),
  q('obturator_nerve', 'Entrapment at the obturator canal', 'After pelvic surgery, a patient has pain in the inner thigh and weak hip adduction. Which nerve is affected?', ['femoral_nerve', 'superior_gluteal_nerve', 'lateral_femoral_cutaneous_nerve']),
  q('lateral_femoral_cutaneous_nerve', 'Entrapment near the inguinal ligament', 'A patient has burning pain and tingling over the front and outer side of the thigh. Strength and the patellar reflex are normal. Which nerve is trapped?', ['femoral_nerve', 'obturator_nerve', 'saphenous_nerve']),
  q('superior_gluteal_nerve', 'Paresis weakens hip abduction', 'When a patient stands on one leg, the pelvis drops toward the lifted leg (positive Trendelenburg sign). Which nerve is affected on the standing side?', ['inferior_gluteal_nerve', 'obturator_nerve', 'femoral_nerve']),
  q('inferior_gluteal_nerve', 'Injury denervates gluteus maximus', 'After hip surgery, a patient struggles to rise from a chair and leans the trunk backward when the heel strikes the ground. Which nerve was injured?', ['superior_gluteal_nerve', 'obturator_nerve', 'common_fibular_nerve']),
  q('pudendal_nerve', 'The pudendal nerve gives voluntary control', 'Which nerve gives voluntary control of the external urethral sphincter?', ['obturator_nerve', 'inferior_gluteal_nerve', 'genitofemoral_nerve']),
  q('genitofemoral_nerve', 'In the cremasteric reflex', 'Stroking the inner thigh makes the testis rise. Which nerve carries the motor part of this reflex?', ['pudendal_nerve', 'obturator_nerve', 'sciatic_nerve']),
  q('cauda_equina', 'Cauda equina syndrome', 'A large disc herniation causes low back pain, numbness of the saddle area and loss of bladder control. What is compressed?', ['sciatic_nerve', 'femoral_nerve', 'obturator_nerve']),

  // Cranial nerves and the visual pathway
  q('olfactory_nerve', 'Head trauma that fractures', 'After a fracture of the cribriform plate, a patient cannot smell and clear fluid leaks from the nose. Which nerve is torn?', ['optic_nerve', 'maxillary_nerve', 'facial_nerve']),
  q('optic_chiasm', 'Pressure on the middle of the chiasm', 'A patient has lost the outer half of vision in both eyes. Where is the lesion?', ['optic_nerve', 'optic_tract', 'occipital_lobe']),
  q('optic_tract', 'A lesion of one optic tract', 'A patient has lost the same half of the visual field in both eyes, for example the left half of each. Which of these is damaged?', ['optic_nerve', 'optic_chiasm', 'oculomotor_nerve']),
  q('oculomotor_nerve', 'An aneurysm of the posterior communicating artery', 'An aneurysm of the posterior communicating artery causes an eye palsy with a dilated pupil. Which nerve is compressed?', ['trochlear_nerve', 'abducens_nerve', 'optic_nerve']),
  q('trochlear_nerve', 'Trochlear nerve palsy causes', 'A patient has vertical double vision that is worse when going down stairs or reading. Which nerve is affected?', ['abducens_nerve', 'optic_nerve', 'ophthalmic_nerve']),
  q('abducens_nerve', 'Abducens nerve palsy turns', 'One eye is turned inward, and double vision gets worse when the patient looks toward that side. Which nerve is affected?', ['oculomotor_nerve', 'trochlear_nerve', 'optic_nerve']),
  q('ophthalmic_nerve', 'Shingles in the V1 area', 'A patient with shingles has a rash on the tip of the nose, which warns that the eye may be involved. Which nerve is affected?', ['maxillary_nerve', 'facial_nerve', 'olfactory_nerve']),
  q('facial_nerve', 'Bell palsy', 'One whole side of the face is weak, including the forehead. Which nerve is affected?', ['trigeminal_nerve', 'glossopharyngeal_nerve', 'hypoglossal_nerve']),
  q('vestibulocochlear_nerve', 'A vestibular schwannoma usually', 'A patient has hearing loss and ringing in one ear, with imbalance. A schwannoma is found. Which nerve does it most likely grow from?', ['trigeminal_nerve', 'vagus_nerve', 'glossopharyngeal_nerve']),
  q('glossopharyngeal_nerve', 'In the gag reflex', 'Which nerve is the sensory limb of the gag reflex?', ['vagus_nerve', 'hypoglossal_nerve', 'facial_nerve']),
  q('vagus_nerve', 'A vagus nerve lesion lets', 'The palate sags on one side and the uvula points to the other side. Which nerve is affected on the sagging side?', ['hypoglossal_nerve', 'facial_nerve', 'lingual_nerve']),
  q('hypoglossal_nerve', 'A lower motor neuron lesion', 'When stuck out, the tongue points to one side, and that side of it is wasted and twitching. Which nerve is injured?', ['glossopharyngeal_nerve', 'vagus_nerve', 'lingual_nerve']),
  q('lingual_nerve', 'The lingual nerve runs close', 'After a lower wisdom tooth is removed, one side of the tongue is numb and has lost taste. Which nerve was injured?', ['mental_nerve', 'hypoglossal_nerve', 'buccal_nerve']),
  q('mental_nerve', 'Dental surgery can injure', 'After dental surgery, the lower lip and chin are numb. Which of these nerves was injured?', ['lingual_nerve', 'buccal_nerve', 'maxillary_nerve']),
  q('sympathetic_trunk', 'Interrupting the sympathetic supply', 'A patient has a drooping eyelid, a small pupil and no sweating on the same side of the face. What is damaged?', ['oculomotor_nerve', 'facial_nerve', 'optic_nerve']),

  // Arteries of the head and brain
  q('middle_meningeal_artery', 'A blow to the side of the head', 'A blow to the side of the head fractures the pterion and causes an epidural hematoma. Which artery is torn?', ['anterior_cerebral_artery', 'superficial_temporal_artery', 'basilar_artery']),
  q('anterior_cerebral_artery', 'A stroke in the territory', 'After a stroke, the opposite side of the body is weak and numb, the leg more than the arm. Which artery is blocked?', ['middle_cerebral_artery_m1_segment', 'posterior_cerebral_artery', 'basilar_artery']),
  q('middle_cerebral_artery_m1_segment', 'A stroke in its territory', 'After a stroke, the opposite side of the body is weak and numb, the face and arm more than the leg. Which artery is blocked?', ['anterior_cerebral_artery', 'posterior_cerebral_artery', 'anterior_spinal_artery']),
  q('posterior_cerebral_artery', 'A posterior cerebral artery stroke', 'After a stroke, a patient has lost the opposite half of the visual field, but central vision is spared. Which artery is blocked?', ['anterior_cerebral_artery', 'anterior_inferior_cerebellar_artery', 'posterior_inferior_cerebellar_artery']),
  q('posterior_inferior_cerebellar_artery', 'Loss of its blood supply', 'A stroke causes vertigo, trouble swallowing, hoarseness and Horner syndrome. Which of these arteries is blocked?', ['anterior_inferior_cerebellar_artery', 'anterior_spinal_artery', 'posterior_cerebral_artery']),
  q('anterior_inferior_cerebellar_artery', 'An AICA stroke', 'A stroke causes hearing loss, facial weakness, vertigo and unsteadiness on the same side. Which artery is blocked?', ['posterior_inferior_cerebellar_artery', 'posterior_cerebral_artery', 'anterior_cerebral_artery']),
  q('basilar_artery', 'Blockage of the basilar artery', 'After a stroke, a patient is awake but can move only the eyes, up and down. Which artery is blocked?', ['anterior_cerebral_artery', 'middle_cerebral_artery_m1_segment', 'posterior_inferior_cerebellar_artery']),
  q('anterior_spinal_artery', 'When the anterior spinal artery', 'Below one level of the body, both sides lose strength and the sense of pain and temperature, but vibration and position sense remain. Which artery is blocked?', ['anterior_cerebral_artery', 'posterior_inferior_cerebellar_artery', 'posterior_cerebral_artery']),
  q('central_retinal_artery', 'Blockage causes sudden', 'A patient suddenly loses vision in one eye without pain. The retina is pale, with a cherry-red spot. Which artery is blocked?', ['posterior_cerebral_artery', 'superficial_temporal_artery', 'anterior_ethmoidal_artery']),
  q('anterior_communicating_artery', 'It is the most common site', 'Which artery is the most common site of aneurysms inside the skull?', ['basilar_artery', 'posterior_inferior_cerebellar_artery', 'posterior_cerebral_artery']),
  q('superficial_temporal_artery', 'A biopsy of the superficial', 'Which artery is classically biopsied to look for giant cell arteritis?', ['facial_artery', 'middle_meningeal_artery', 'posterior_ethmoidal_artery']),

  // Other vessels
  q('anterior_interventricular_artery', 'The LAD is the coronary artery', 'A heart attack raises the ST segment in chest leads V1 to V4. Which vessel is blocked?', ['right_coronary_artery', 'circumflex_artery_of_heart', 'great_cardiac_vein']),
  q('right_coronary_artery', 'A blocked right coronary artery', 'A heart attack raises the ST segment in leads II, III and aVF, and the heartbeat is slow. Which vessel is most likely blocked?', ['anterior_interventricular_artery', 'great_cardiac_vein', 'left_coronary_artery']),
  q('subclavian_artery', 'In subclavian steal', 'Using one arm makes a patient dizzy, because blood flows backward down the vertebral artery. Which artery is narrowed?', ['common_carotid_artery', 'internal_carotid_artery', 'external_carotid_artery']),
  q('internal_thoracic_artery', 'The left internal thoracic artery', 'Which artery is the preferred graft for bypassing the left anterior descending coronary artery?', ['brachial_artery', 'thoracodorsal_artery', 'inferior_epigastric_artery'], 'left'),
  q('brachial_artery', 'Displaced supracondylar humeral fractures', 'A displaced fracture just above the elbow cuts off blood to the forearm. Without treatment, the hand can stay bent (Volkmann contracture). Which artery is injured?', ['lateral_thoracic_artery', 'thoracodorsal_artery', 'posterior_circumflex_humeral_artery']),
  q('inferior_thyroid_artery', 'The recurrent laryngeal nerve runs close', 'Tying off which artery in neck surgery can injure the recurrent laryngeal nerve?', ['facial_artery', 'occipital_artery', 'suprascapular_artery']),
  q('gastroduodenal_artery', 'An ulcer in the back wall', 'An ulcer in the back wall of the duodenum bleeds heavily. Which artery did it erode?', ['left_gastric_artery', 'splenic_artery', 'inferior_mesenteric_artery']),
  q('superior_mesenteric_artery', 'An embolus that lodges', 'An embolus causes severe abdominal pain that seems out of proportion to the physical examination. Which artery is most likely blocked?', ['renal_artery', 'splenic_artery', 'left_gastric_artery']),
  q('renal_artery', 'Narrowing of the renal artery', 'A young woman with fibromuscular dysplasia has high blood pressure. Which artery is narrowed?', ['splenic_artery', 'superior_mesenteric_artery', 'common_iliac_artery']),
  q('inferior_epigastric_artery', 'An indirect inguinal hernia', 'Which artery separates an indirect inguinal hernia (lateral to it) from a direct one (medial to it)?', ['obturator_artery', 'internal_pudendal_artery', 'superior_epigastric_artery']),
  q('medial_circumflex_femoral_artery', 'Because its retinacular branches', 'The neck of the thigh bone breaks, and the head of the bone dies. Which artery was damaged?', ['superior_gluteal_artery', 'internal_pudendal_artery', 'popliteal_artery']),
  q('popliteal_artery', 'Tethered proximally', 'Which artery can rupture in a knee dislocation, because it is held in place above and below the joint?', ['deep_femoral_artery', 'medial_circumflex_femoral_artery', 'obturator_artery']),
  q('splenic_vein', 'A clot in the splenic vein', 'After pancreatitis, a patient without cirrhosis has varices in the stomach. Which vein is blocked?', ['superior_mesenteric_vein', 'inferior_mesenteric_vein', 'renal_vein']),
  q('hepatic_veins', 'Blockage of the hepatic veins', 'A patient whose blood clots easily has abdominal pain, an enlarged liver and ascites (Budd-Chiari syndrome). What is blocked?', ['splenic_vein', 'inferior_mesenteric_vein', 'superior_mesenteric_vein']),
  q('renal_vein', 'The left testicular vein empties', 'A varicocele on the left can come from pressure on which vein on that side?', ['external_iliac_vein', 'internal_iliac_vein', 'femoral_vein'], 'left'),
  q('facial_vein', 'The facial vein connects', 'An infection of the upper lip spreads to the cavernous sinus. Which vein most likely carried it?', ['external_jugular_vein', 'anterior_jugular_vein', 'occipital_vein']),

  // Brain
  q('hippocampus', 'Damage to both hippocampi', 'After damage on both sides of the brain, a patient cannot form new memories. Which of these is damaged?', ['caudate_nucleus', 'angular_gyrus', 'postcentral_gyrus']),
  q('amygdala', 'Damage to both amygdalae', 'A patient shows little fear, puts objects in the mouth, overeats and has increased sexual behavior. What is damaged on both sides?', ['hippocampus', 'caudate_nucleus', 'thalamus']),
  q('angular_gyrus', 'Damage to the angular gyrus', 'A patient has trouble writing, calculating, naming fingers, and telling left from right. Which part of the dominant hemisphere is damaged?', ['inferior_frontal_gyrus', 'fusiform_gyrus', 'precentral_gyrus']),
  q('inferior_frontal_gyrus', 'Damage to the Broca area', 'A patient understands well, but the speech is not fluent and the patient is frustrated. Which part of the dominant hemisphere is damaged?', ['posterior_part_of_superior_temporal_gyrus', 'angular_gyrus', 'fusiform_gyrus']),
  q('posterior_part_of_superior_temporal_gyrus', 'Damage to the Wernicke area', 'A patient speaks fluently but makes no sense, and understands poorly. Which part of the dominant hemisphere is damaged?', ['inferior_frontal_gyrus', 'postcentral_gyrus', 'precentral_gyrus']),
  q('supramarginal_gyrus', 'Damage to the arcuate fasciculus', 'A patient speaks fluently and understands, but cannot repeat phrases. Which part of the dominant hemisphere is damaged?', ['inferior_frontal_gyrus', 'fusiform_gyrus', 'precentral_gyrus']),
  q('fusiform_gyrus', 'Damage here, usually on both sides', 'A patient can see well but cannot recognize familiar faces. Which part of the brain is damaged?', ['angular_gyrus', 'postcentral_gyrus', 'inferior_frontal_gyrus']),
  q('postcentral_gyrus', 'Damage here causes loss of fine', 'With the eyes closed, a patient cannot recognize an object by touch with the opposite hand. Which part of the brain is damaged?', ['precentral_gyrus', 'fusiform_gyrus', 'inferior_frontal_gyrus']),
  q('middle_frontal_gyrus', 'After a stroke that destroys', 'After a stroke, both eyes look toward the side of the lesion. Which part of the brain is damaged?', ['postcentral_gyrus', 'angular_gyrus', 'fusiform_gyrus']),
  q('mammillary_bodies', 'Lack of thiamine', 'A patient with alcohol use disorder has confusion, abnormal eye movements and unsteady walking from a lack of thiamine. Which of these is damaged?', ['amygdala', 'putamen', 'pineal_gland']),
  q('caudate_nucleus', 'In Huntington disease', 'A patient has dance-like movements and dementia from Huntington disease. Which of these shrinks?', ['cerebellum', 'pineal_gland', 'amygdala']),
  q('putamen', 'The putamen is the most common', 'Which structure is the most common site of brain bleeding caused by high blood pressure?', ['hippocampus', 'amygdala', 'caudate_nucleus']),
  q('internal_capsule', 'A small (lacunar) stroke', 'A small stroke weakens the opposite face, arm and leg without loss of sensation. Which of these is damaged?', ['thalamus', 'hippocampus', 'cerebellum']),
  q('thalamus', 'A thalamic stroke', 'After a stroke, sensation is lost on the opposite side of the body. Weeks later, burning pain develops there. What is damaged?', ['putamen', 'cerebellum', 'hippocampus']),
  q('cerebellum', 'Damage to one hemisphere causes clumsy', 'A patient has clumsy limbs and a tremor during movement on the same side as the lesion. What is damaged?', ['putamen', 'caudate_nucleus', 'hippocampus']),
  q('pineal_gland', 'A pineal tumor can press', 'A tumor presses on the midbrain, and the patient cannot look up. Where is the tumor?', ['hypothalamus', 'amygdala', 'optic_chiasm']),
  q('midbrain', 'Weber syndrome', 'A stroke causes an oculomotor nerve palsy on one side and weakness of the opposite side of the body. Where is it?', ['pons', 'medulla_oblongata', 'thalamus']),
  q('pons', 'Correcting a low blood sodium', 'A low blood sodium level is corrected too fast. Which part of the brain can lose its myelin?', ['medulla_oblongata', 'midbrain', 'hippocampus']),
  q('medulla_oblongata', 'Medial medullary syndrome', 'A stroke causes weakness and loss of position sense on the opposite side, and the tongue points toward the lesion. Where is it?', ['midbrain', 'pons', 'thalamus']),

  // Bones
  q('scaphoid_bone', 'Pain in the anatomical snuffbox', 'After a fall, a patient has pain in the anatomical snuffbox, but the first X-ray looks normal. Which bone may be broken?', ['lunate_bone', 'hamate_bone', 'pisiform_bone']),
  q('lunate_bone', 'Forward dislocation can compress', 'Forward dislocation of which bone can compress the median nerve in the carpal tunnel?', ['pisiform_bone', 'triquetrum_bone', 'trapezoid_bone']),
  q('hamate_bone', 'A blow from a bat', 'A golfer has pain at the heel of the hand beneath the little finger after a hard swing. Which bone has a broken hook?', ['scaphoid_bone', 'trapezium_bone', 'lunate_bone']),
  q('first_metacarpal_bone', 'A Bennett fracture', 'Which bone is broken in a Bennett fracture?', ['second_metacarpal_bone', 'fourth_metacarpal_bone', 'fifth_metacarpal_bone']),
  q('fifth_metacarpal_bone', 'A break through the neck', 'Which bone is broken in a boxer’s fracture?', ['first_metacarpal_bone', 'third_metacarpal_bone', 'second_metacarpal_bone']),
  q('radius', 'A Colles fracture displaces', 'After a fall, the wrist has a dinner-fork shape (Colles fracture). Which bone is broken?', ['scaphoid_bone', 'lunate_bone', 'humerus']),
  q('atlas_c1', 'A Jefferson fracture', 'A diver hits the top of the head and has a burst fracture (Jefferson fracture). Which vertebra is broken?', ['axis_c2', 'vertebra_c5', 'vertebra_c7']),
  q('axis_c2', 'A hangman', 'Which vertebra is broken in a hangman’s fracture?', ['atlas_c1', 'vertebra_c5', 'vertebra_c7']),
  q('vertebra_l5', 'A stress fracture of the pars', 'At which vertebra is a stress fracture of the pars interarticularis (spondylolysis) most common?', ['vertebra_l2', 'vertebra_t12', 'vertebra_c7']),
  q('talus', 'Lacking muscular attachments', 'A displaced fracture through the neck of which foot bone often leads to avascular necrosis?', ['calcaneus', 'cuboid_bone', 'navicular_bone']),

  // Muscles
  q('supraspinatus', 'Because its tendon passes', 'Which rotator cuff tendon is torn most often?', ['infraspinatus', 'teres_minor', 'subscapularis']),
  q('serratus_anterior', 'Injury to the long thoracic nerve', 'The scapula wings out when a patient pushes against a wall after armpit surgery. Which muscle is weak?', ['latissimus_dorsi', 'pectoralis_minor', 'teres_major']),
  q('masseter', 'Painful spasm of the masseter', 'A patient with tetanus cannot open the mouth. Spasm of which of these muscles is a main sign?', ['platysma', 'orbicularis_oris', 'sternocleidomastoid']),
  q('adductor_pollicis', 'With ulnar nerve palsy', 'A patient bends the tip of the thumb to hold a sheet of paper in a pinch (Froment sign). Which muscle is weak?', ['opponens_pollicis', 'abductor_pollicis_brevis', 'extensor_pollicis_longus']),

  // Organs and lymph nodes
  q('spleen', 'The spleen is one of the organs', 'After a blow to the abdomen, a patient has pain in the left shoulder (Kehr sign). Which organ is most likely injured?', ['gallbladder', 'vermiform_appendix', 'urinary_bladder']),
  q('gallbladder', 'In acute cholecystitis', 'Pressing under the right ribs stops a patient from breathing in (Murphy sign). Which organ is inflamed?', ['stomach', 'pancreas', 'vermiform_appendix']),
  q('vermiform_appendix', 'Appendicitis often starts', 'Pain starts around the navel, then moves to McBurney point. Which organ is inflamed?', ['gallbladder', 'spleen', 'pancreas']),
  q('pancreas', 'Cancer in the head of the pancreas', 'A patient has jaundice without pain, because a tumor blocks the bile duct. Which of these organs is it most likely in?', ['stomach', 'spleen', 'kidney']),
  q('esophagus', 'In achalasia', 'A barium swallow shows a “bird beak” narrowing (achalasia). Which organ is affected?', ['stomach', 'duodenum', 'trachea']),
  q('duodenum', 'Duodenal atresia gives', 'A newborn with Down syndrome has a “double bubble” on X-ray. Which organ did not open?', ['esophagus', 'rectum', 'gallbladder']),
  q('thymus', 'Thymoma', 'A patient with myasthenia gravis has a tumor linked to that disease. Which organ is it in?', ['thyroid_gland', 'adrenal_gland', 'pancreas']),
  q('parathyroid_glands', 'Primary hyperparathyroidism', 'A patient has high calcium and kidney stones from a single benign adenoma. Which gland is it in?', ['thyroid_gland', 'adrenal_gland', 'thymus']),
  q('adrenal_gland', 'A pheochromocytoma', 'A patient has attacks of headache, sweating and a fast heartbeat, with high blood pressure. Which organ most likely has a tumor?', ['thymus', 'parathyroid_glands', 'spleen']),
  q('lumbar_nodes', 'Testicular cancer usually', 'Testicular cancer usually spreads first to which lymph nodes?', ['superficial_inguinal_nodes', 'supraclavicular_nodes', 'axillary_nodes']),
  q('superficial_inguinal_nodes', 'A cancer in the lower anal canal', 'A cancer of the anal canal below the pectinate line can spread to which lymph nodes?', ['lumbar_nodes', 'inferior_mesenteric_nodes', 'superior_mesenteric_nodes']),
  q('supraclavicular_nodes', 'An enlarged left supraclavicular', 'Which enlarged lymph node on the left can be a sign of stomach cancer?', ['axillary_nodes', 'submental_nodes', 'superficial_inguinal_nodes'], 'left'),
  q('jugulodigastric_node', 'An enlarged node here', 'Which enlarged lymph node can be the first sign of a cancer of the tonsil?', ['submental_nodes', 'axillary_nodes', 'parasternal_nodes']),
];
