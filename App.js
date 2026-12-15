import React, { useEffect, useRef, useState } from 'react';
import { Alert, BackHandler, Image, NativeEventEmitter, NativeModules, SafeAreaView, ScrollView, StatusBar, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';

const { ScreenDetector } = NativeModules;
const events = ScreenDetector ? new NativeEventEmitter(ScreenDetector) : null;
const makeId = (prefix) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function parseTarget(raw) { return raw.trim().replace(/^['"]|['"]$/g, ''); }
function parseCommand(raw) {
  const line = raw.split('#')[0].trim();
  if (!line) return null;
  const [commandPart, conditionPart] = line.split(/,\s*if\s+/i);
  const condition = conditionPart ? conditionPart.match(/^([01])\s*=\s*(.+)$/i) : null;
  const match = commandPart.trim().match(/^(wait|search_img|clic_img|search_txt|clic_txt)\s*\((.*)\)$/i);
  if (!match) throw new Error(`Commande inconnue : ${line}`);
  const command = match[1].toLowerCase();
  const args = match[2].split(',').map((item) => item.trim()).filter(Boolean);
  let frequency = 1;
  if (args.length && /^f\s*=\s*\d+$/i.test(args[args.length - 1])) frequency = Number(args.pop().split('=')[1]);
  if (command === 'wait') {
    const waitMatch = args.join('').match(/^(\d+(?:\.\d+)?)s$/i);
    if (!waitMatch) throw new Error(`Durée invalide : ${match[2]}`);
    return { command, seconds: Number(waitMatch[1]), condition: condition ? Number(condition[1]) : null, action: condition ? parseCommand(condition[2]) : null };
  }
  if (!args.length) throw new Error(`Argument manquant dans : ${line}`);
  return { command, target: parseTarget(args[0]), frequency, condition: condition ? Number(condition[1]) : null, action: condition ? parseCommand(condition[2]) : null };
}

export default function App() {
  const [page, setPage] = useState('home');
  const [templates, setTemplates] = useState([]);
  const [texts, setTexts] = useState([]);
  const [newImageName, setNewImageName] = useState('');
  const [newTextTitle, setNewTextTitle] = useState('');
  const [newTextValue, setNewTextValue] = useState('');
  const [tasks, setTasks] = useState([{ id: 'task-1', name: 'Tâche principale', script: '', status: 'Prête' }]);
  const [selectedTaskId, setSelectedTaskId] = useState(null);
  const [taskScript, setTaskScript] = useState('');
  const [error, setError] = useState('');
  const [runningTaskId, setRunningTaskId] = useState(null);
  const [detectionThreshold, setDetectionThreshold] = useState('80');
  const [detectionDelay, setDetectionDelay] = useState('1000');
  const controls = useRef({});
  const actionLock = useRef(Promise.resolve());
  const subscriptions = useRef([]);

  useEffect(() => { loadTemplates(); loadTexts(); if (!events) return undefined; subscriptions.current = [events.addListener('templateSaved', ({ template }) => { if (template) setTemplates((current) => [template, ...current.filter((item) => item.id !== template.id)]); }), events.addListener('detectorError', ({ message }) => showError(message))]; return () => subscriptions.current.forEach((subscription) => subscription.remove()); }, []);
  const showError = (message) => { setError(message || 'Une erreur Android est survenue.'); Alert.alert('Erreur Android', message || 'Une erreur est survenue.'); };
  const loadTemplates = async () => { try { if (ScreenDetector?.getTemplates) setTemplates((await ScreenDetector.getTemplates()) || []); } catch (e) { showError(e.message); } };
  const loadTexts = async () => { try { if (ScreenDetector?.getTexts) { const value = await ScreenDetector.getTexts(); const parsed = JSON.parse(value || '[]'); setTexts(Array.isArray(parsed) ? parsed : []); } } catch (e) { showError(e.message); } };
  const saveTexts = async (next) => { setTexts(next); try { if (ScreenDetector?.saveTexts) await ScreenDetector.saveTexts(JSON.stringify(next)); } catch (e) { showError(e.message); } };
  const captureImage = async () => { if (!ScreenDetector?.startTemplateCapture) { showError('Le module de capture Android est indisponible.'); return; } try { await ScreenDetector.startTemplateCapture({ name: newImageName.trim() || `Image ${templates.length + 1}` }); setNewImageName(''); } catch (e) { showError(e.message); } };
  const renameImage = async (item, name) => { setTemplates((current) => current.map((value) => value.id === item.id ? { ...value, name } : value)); try { if (ScreenDetector?.renameTemplate) await ScreenDetector.renameTemplate(item.id, name); } catch (e) { showError(e.message); } };
  const addText = () => { const title = newTextTitle.trim(); const value = newTextValue.trim(); if (!title || !value) { Alert.alert('Texte incomplet', 'Saisissez le titre et le texte à rechercher.'); return; } saveTexts([{ id: makeId('text'), title, text: value }, ...texts]); setNewTextTitle(''); setNewTextValue(''); };
  const deleteText = (item) => Alert.alert('Supprimer le texte ?', item.title, [{ text: 'Annuler', style: 'cancel' }, { text: 'Supprimer', style: 'destructive', onPress: () => saveTexts(texts.filter((value) => value.id !== item.id)) }]);
  const deleteImage = (item) => Alert.alert('Supprimer l’image ?', item.name, [{ text: 'Annuler', style: 'cancel' }, { text: 'Supprimer', style: 'destructive', onPress: async () => { try { if (ScreenDetector?.deleteTemplate) await ScreenDetector.deleteTemplate(item.id); } catch (e) { showError(e.message); } setTemplates((current) => current.filter((value) => value.id !== item.id)); } }]);
  const openTask = (task) => { setSelectedTaskId(task.id); setTaskScript(task.script || ''); };
  const addTask = () => { const task = { id: makeId('task'), name: `Tâche ${tasks.length + 1}`, script: '', status: 'Prête' }; setTasks((current) => [...current, task]); openTask(task); };
  const renameTask = (taskId, name) => setTasks((current) => current.map((task) => task.id === taskId ? { ...task, name } : task));
  const closeTaskEditor = () => { setTasks((current) => current.map((task) => task.id === selectedTaskId ? { ...task, script: taskScript } : task)); setSelectedTaskId(null); };

  const withActionLock = async (operation, taskId) => { let release; const previous = actionLock.current; actionLock.current = new Promise((resolve) => { release = resolve; }); await previous; try { if (controls.current[taskId]?.stopped) return false; return await operation(); } finally { release(); } };
  const detectorCall = async (kind, target) => {
    const isImage = kind.endsWith('_img');
    const shouldClick = kind.startsWith('clic_');
    if (!ScreenDetector?.startDetection || !events) throw new Error('Le module Android de détection n’est pas disponible.');
    let templateId = null;
    if (isImage) {
      const template = templates.find((item) => item.name === target || item.id === target);
      if (!template) throw new Error(`Image introuvable : ${target}`);
      templateId = template.id;
    }
    return new Promise(async (resolve, reject) => {
      let finished = false;
      const finish = async (value) => { if (finished) return; finished = true; subscription.remove(); clearTimeout(timeout); try { if (ScreenDetector.stopDetection) await ScreenDetector.stopDetection(); } catch (_) {} resolve(Boolean(value)); };
      const subscription = events.addListener('detectionResult', (result) => finish(result?.found));
      const timeout = setTimeout(() => finish(false), 15000);
      try { await ScreenDetector.startDetection({ templateId, targetText: isImage ? '' : target, threshold: Number(detectionThreshold) / 100, delayMs: Number(detectionDelay), clickOnMatch: shouldClick }); } catch (e) { if (!finished) { finished = true; subscription.remove(); clearTimeout(timeout); reject(e); } }
    });
  };
  const executeCommand = async (parsed, taskId) => {
    if (controls.current[taskId]?.stopped) return false;
    if (controls.current[taskId]?.paused) await new Promise((resolve) => { controls.current[taskId].resume = resolve; });
    if (parsed.command === 'wait') { await sleep(parsed.seconds * 1000); return true; }
    let result = false; const attempts = parsed.frequency === 0 ? Number.MAX_SAFE_INTEGER : parsed.frequency;
    for (let index = 0; index < attempts; index += 1) { if (controls.current[taskId]?.stopped) return false; result = await withActionLock(() => detectorCall(parsed.command, parsed.target), taskId); if (result) break; if (index + 1 < attempts) await sleep(300); }
    if (parsed.condition !== null) return result === Boolean(parsed.condition) ? executeCommand(parsed.action, taskId) : false;
    return result;
  };
  const runTask = async (task) => {
    if (runningTaskId && runningTaskId !== task.id) { Alert.alert('Exécution en cours', 'Arrêtez d’abord la tâche actuelle.'); return; }
    const lines = (task.script || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    if (!lines.length) { Alert.alert('Script vide', 'Ajoutez des commandes avant de lancer la tâche.'); return; }
    try { const parsedLines = lines.map(parseCommand).filter(Boolean); controls.current[task.id] = { paused: false, stopped: false }; setRunningTaskId(task.id); setTasks((current) => current.map((value) => value.id === task.id ? { ...value, status: 'En cours' } : value)); await Promise.all(parsedLines.map((command) => executeCommand(command, task.id))); if (!controls.current[task.id].stopped) setTasks((current) => current.map((value) => value.id === task.id ? { ...value, status: 'Terminée' } : value)); } catch (e) { setTasks((current) => current.map((value) => value.id === task.id ? { ...value, status: 'Erreur' } : value)); showError(e.message); } finally { setRunningTaskId(null); delete controls.current[task.id]; }
  };
  const togglePause = (task) => { const control = controls.current[task.id]; if (!control) return; control.paused = !control.paused; setTasks((current) => current.map((value) => value.id === task.id ? { ...value, status: control.paused ? 'En pause' : 'En cours' } : value)); if (!control.paused && control.resume) { const resume = control.resume; control.resume = null; resume(); } };
  const stopTask = (task) => { const control = controls.current[task.id]; if (!control) return; control.stopped = true; if (control.resume) control.resume(); setTasks((current) => current.map((value) => value.id === task.id ? { ...value, status: 'Arrêtée' } : value)); };
  useEffect(() => { const subscription = BackHandler.addEventListener('hardwareBackPress', () => { if (selectedTaskId) { closeTaskEditor(); return true; } if (page !== 'home') { setPage('home'); return true; } return false; }); return () => subscription.remove(); }, [page, selectedTaskId, taskScript]);

  const Header = ({ title, subtitle, onBack }) => <View style={styles.header}><TouchableOpacity onPress={onBack || (() => setPage('home'))}><Text style={styles.back}>‹</Text></TouchableOpacity><View style={styles.headerText}><Text style={styles.title}>{title}</Text><Text style={styles.subtitle}>{subtitle}</Text></View></View>;
  const renderHome = () => <View style={styles.home}><Text style={styles.brand}>MACRORIFY</Text><Text style={styles.homeSubtitle}>Choisissez une liste</Text><TouchableOpacity style={styles.homeButton} onPress={() => setPage('images')}><Text style={styles.homeButtonText}>LISTE DES IMAGES</Text></TouchableOpacity><TouchableOpacity style={[styles.homeButton, styles.textButton]} onPress={() => setPage('texts')}><Text style={styles.homeButtonText}>LISTE DES TEXTES</Text></TouchableOpacity><TouchableOpacity style={[styles.homeButton, styles.taskButton]} onPress={() => setPage('tasks')}><Text style={styles.homeButtonText}>LISTE DES TÂCHES</Text></TouchableOpacity></View>;
  const renderImages = () => <ScrollView contentContainerStyle={styles.content}><Header title="LISTE DES IMAGES" subtitle="Images modèles enregistrées" /><View style={styles.addPanel}><TextInput value={newImageName} onChangeText={setNewImageName} style={styles.input} placeholder="Nom de la nouvelle image" placeholderTextColor="#64748b" /><TouchableOpacity style={styles.addButton} onPress={captureImage}><Text style={styles.buttonText}>＋ Capturer une image</Text></TouchableOpacity></View>{templates.length === 0 && <Text style={styles.empty}>Aucune image enregistrée.</Text>}{templates.map((item) => <View key={item.id} style={styles.imageRow}>{item.previewUri || item.uri ? <Image source={{ uri: item.previewUri || item.uri }} style={styles.preview} /> : <View style={[styles.preview, styles.previewEmpty]}><Text style={styles.previewEmptyText}>Aperçu</Text></View>}<TextInput value={item.name || ''} onChangeText={(name) => renameImage(item, name)} style={styles.nameInput} placeholder="Nom de l’image" placeholderTextColor="#64748b" /><TouchableOpacity onPress={() => deleteImage(item)}><Text style={styles.delete}>×</Text></TouchableOpacity></View>)}</ScrollView>;
  const renderTexts = () => <ScrollView contentContainerStyle={styles.content}><Header title="LISTE DES TEXTES" subtitle="Textes personnalisés enregistrés" /><View style={styles.addPanel}><TextInput value={newTextTitle} onChangeText={setNewTextTitle} style={styles.input} placeholder="Titre du texte" placeholderTextColor="#64748b" /><TextInput value={newTextValue} onChangeText={setNewTextValue} style={styles.input} placeholder="Texte à rechercher" placeholderTextColor="#64748b" /><TouchableOpacity style={styles.addButton} onPress={addText}><Text style={styles.buttonText}>＋ Ajouter un texte</Text></TouchableOpacity></View>{texts.length === 0 && <Text style={styles.empty}>Aucun texte enregistré.</Text>}{texts.map((item) => <View key={item.id} style={styles.textRow}><View style={styles.textIcon}><Text style={styles.textIconLabel}>T</Text></View><Text style={styles.textTitle}>{item.title} = {item.text}</Text><TouchableOpacity onPress={() => deleteText(item)}><Text style={styles.delete}>×</Text></TouchableOpacity></View>)}</ScrollView>;
  const renderTaskRow = (task) => <View key={task.id} style={styles.taskRow}><View style={styles.taskIcon}><Text style={styles.taskIconLabel}>✓</Text></View><TextInput value={task.name} onChangeText={(name) => renameTask(task.id, name)} style={styles.taskNameInput} placeholder="Nom de la tâche" placeholderTextColor="#64748b" /><Text style={styles.taskStatus}>{task.status}</Text>{runningTaskId === task.id ? <><TouchableOpacity style={styles.controlButton} onPress={() => togglePause(task)}><Text style={styles.controlText}>{task.status === 'En pause' ? '▶' : 'Ⅱ'}</Text></TouchableOpacity><TouchableOpacity style={styles.stopButton} onPress={() => stopTask(task)}><Text style={styles.controlText}>■</Text></TouchableOpacity></> : <TouchableOpacity style={styles.playButton} onPress={() => runTask(task)}><Text style={styles.playText}>▶</Text></TouchableOpacity>}<TouchableOpacity onPress={() => openTask(task)}><Text style={styles.taskArrow}>›</Text></TouchableOpacity></View>;
  const renderTasks = () => <ScrollView contentContainerStyle={styles.content}>{selectedTaskId ? <><Header title={tasks.find((task) => task.id === selectedTaskId)?.name || 'TÂCHE'} subtitle="Éditeur du script de la tâche" onBack={closeTaskEditor} /><View style={styles.taskEditor}><Text style={styles.editorLabel}>MODULE 4 — DÉTECTION / EXÉCUTION</Text><View style={styles.settingsRow}><View style={styles.settingItem}><Text style={styles.settingLabel}>Seuil (%)</Text><TextInput value={detectionThreshold} onChangeText={setDetectionThreshold} keyboardType="numeric" style={styles.smallInput} /></View><View style={styles.settingItem}><Text style={styles.settingLabel}>Délai (ms)</Text><TextInput value={detectionDelay} onChangeText={setDetectionDelay} keyboardType="numeric" style={styles.smallInput} /></View></View><Text style={styles.hint}>Exemple : search_img(Bouton Play),if 1=clic_img(Bouton Play)</Text><TextInput value={taskScript} onChangeText={setTaskScript} style={styles.scriptInput} placeholder={'wait(2s)\nsearch_img(Bouton Play),if 1=clic_img(Bouton Play)'} placeholderTextColor="#64748b" multiline textAlignVertical="top" /><TouchableOpacity style={styles.addButton} onPress={closeTaskEditor}><Text style={styles.buttonText}>← Enregistrer et retourner</Text></TouchableOpacity></View></> : <><Header title="LISTE DES TÂCHES" subtitle="Tâches enregistrées" /><TouchableOpacity style={styles.addButton} onPress={addTask}><Text style={styles.buttonText}>＋ Ajouter une tâche</Text></TouchableOpacity>{tasks.map(renderTaskRow)}</>}</ScrollView>;
  return <SafeAreaView style={styles.safeArea}><StatusBar barStyle="light-content" backgroundColor="#0b1220" />{page === 'home' ? renderHome() : page === 'images' ? renderImages() : page === 'tasks' ? renderTasks() : renderTexts()}{error ? <Text style={styles.error}>{error}</Text> : null}</SafeAreaView>;
}

const styles = StyleSheet.create({ safeArea: { flex: 1, backgroundColor: '#0b1220' }, home: { flex: 1, justifyContent: 'center', padding: 24 }, brand: { color: '#f8fafc', fontSize: 30, fontWeight: '800', textAlign: 'center' }, homeSubtitle: { color: '#94a3b8', textAlign: 'center', marginTop: 8, marginBottom: 34 }, homeButton: { backgroundColor: '#2563eb', borderRadius: 12, paddingVertical: 18, alignItems: 'center', marginBottom: 14 }, textButton: { backgroundColor: '#475569' }, taskButton: { backgroundColor: '#0f766e' }, homeButtonText: { color: '#fff', fontSize: 16, fontWeight: '800' }, content: { padding: 16, paddingBottom: 40 }, header: { flexDirection: 'row', alignItems: 'center', marginBottom: 20 }, back: { color: '#38bdf8', fontSize: 42, lineHeight: 42, paddingRight: 10 }, headerText: { flex: 1 }, title: { color: '#f8fafc', fontSize: 24, fontWeight: '800' }, subtitle: { color: '#94a3b8', fontSize: 13, marginTop: 5 }, addPanel: { backgroundColor: '#111c31', borderColor: '#263653', borderWidth: 1, borderRadius: 12, padding: 13, marginBottom: 16 }, input: { backgroundColor: '#0b1220', borderColor: '#334155', borderWidth: 1, borderRadius: 8, color: '#f8fafc', paddingHorizontal: 12, paddingVertical: 11, marginBottom: 9 }, addButton: { backgroundColor: '#2563eb', borderRadius: 8, paddingVertical: 13, alignItems: 'center', marginTop: 10 }, buttonText: { color: '#fff', fontWeight: '800' }, imageRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#111c31', borderColor: '#263653', borderWidth: 1, borderRadius: 12, padding: 10, marginBottom: 10 }, preview: { width: 70, height: 70, borderRadius: 8, backgroundColor: '#020617' }, previewEmpty: { alignItems: 'center', justifyContent: 'center' }, previewEmptyText: { color: '#64748b', fontSize: 11 }, nameInput: { flex: 1, color: '#f8fafc', borderBottomColor: '#38bdf8', borderBottomWidth: 1, marginHorizontal: 12, paddingVertical: 8 }, delete: { color: '#fb7185', fontSize: 27, paddingLeft: 10 }, empty: { color: '#94a3b8', textAlign: 'center', marginTop: 35 }, error: { position: 'absolute', bottom: 8, left: 16, right: 16, color: '#fda4af', textAlign: 'center' }, textRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#111c31', borderColor: '#263653', borderWidth: 1, borderRadius: 12, padding: 15, marginBottom: 10 }, textIcon: { width: 36, height: 36, borderRadius: 9, backgroundColor: '#16365a', alignItems: 'center', justifyContent: 'center', marginRight: 12 }, textIconLabel: { color: '#7dd3fc', fontSize: 21, fontWeight: '800' }, textTitle: { flex: 1, color: '#f8fafc', fontSize: 14, fontWeight: '700' }, taskEditor: { backgroundColor: '#111c31', borderColor: '#263653', borderWidth: 1, borderRadius: 12, padding: 13 }, editorLabel: { color: '#7dd3fc', fontSize: 13, fontWeight: '800', marginBottom: 10 }, hint: { color: '#94a3b8', fontSize: 12, marginBottom: 10 }, settingsRow: { flexDirection: 'row', gap: 12, marginBottom: 10 }, settingItem: { flex: 1 }, settingLabel: { color: '#94a3b8', fontSize: 12, marginBottom: 5 }, smallInput: { backgroundColor: '#0b1220', borderColor: '#334155', borderWidth: 1, borderRadius: 8, color: '#f8fafc', paddingHorizontal: 10, paddingVertical: 9 }, scriptInput: { minHeight: 300, backgroundColor: '#0b1220', borderColor: '#334155', borderWidth: 1, borderRadius: 8, color: '#f8fafc', padding: 12, fontSize: 15, lineHeight: 22 }, taskRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#111c31', borderColor: '#263653', borderWidth: 1, borderRadius: 12, padding: 10, marginTop: 10 }, taskIcon: { width: 36, height: 36, borderRadius: 9, backgroundColor: '#064e3b', alignItems: 'center', justifyContent: 'center', marginRight: 8 }, taskIconLabel: { color: '#6ee7b7', fontSize: 18, fontWeight: '800' }, taskNameInput: { flex: 1, color: '#f8fafc', fontSize: 14, borderBottomColor: '#38bdf8', borderBottomWidth: 1, marginRight: 7, paddingVertical: 6 }, taskStatus: { color: '#94a3b8', fontSize: 10, marginRight: 5 }, playButton: { backgroundColor: '#16a34a', borderRadius: 18, width: 34, height: 34, alignItems: 'center', justifyContent: 'center' }, playText: { color: '#fff', fontSize: 16, marginLeft: 2 }, controlButton: { backgroundColor: '#d97706', borderRadius: 18, width: 34, height: 34, alignItems: 'center', justifyContent: 'center' }, stopButton: { backgroundColor: '#dc2626', borderRadius: 18, width: 34, height: 34, alignItems: 'center', justifyContent: 'center', marginLeft: 5 }, controlText: { color: '#fff', fontSize: 15 }, taskArrow: { color: '#38bdf8', fontSize: 28, paddingHorizontal: 4 } });
