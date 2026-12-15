import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  BackHandler,
  Image,
  NativeEventEmitter,
  NativeModules,
  SafeAreaView,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

const { ScreenDetector } = NativeModules;
const events = ScreenDetector ? new NativeEventEmitter(ScreenDetector) : null;
const makeId = () => `text-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

export default function App() {
  const [page, setPage] = useState('home');
  const [templates, setTemplates] = useState([]);
  const [texts, setTexts] = useState([]);
  const [newImageName, setNewImageName] = useState('');
  const [newTextTitle, setNewTextTitle] = useState('');
  const [newTextValue, setNewTextValue] = useState('');
  const [tasks, setTasks] = useState([{ id: 'task-1', name: 'Tâche principale', script: '' }]);
  const [selectedTaskId, setSelectedTaskId] = useState(null);
  const [taskScript, setTaskScript] = useState('');
  const [error, setError] = useState('');
  const subscriptions = useRef([]);

  useEffect(() => {
    loadTemplates();
    loadTexts();
    if (!events) return undefined;
    subscriptions.current = [events.addListener('templateSaved', ({ template }) => {
      if (!template) return;
      setTemplates((current) => [template, ...current.filter((item) => item.id !== template.id)]);
      setNewImageName('');
    }), events.addListener('detectorError', ({ message }) => showError(message))];
    return () => subscriptions.current.forEach((subscription) => subscription.remove());
  }, []);

  const showError = (message) => { setError(message || 'Une erreur Android est survenue.'); Alert.alert('Erreur Android', message || 'Une erreur est survenue.'); };
  const loadTemplates = async () => {
    if (!ScreenDetector?.getTemplates) return;
    try { setTemplates((await ScreenDetector.getTemplates()) || []); } catch (e) { showError(e.message); }
  };
  const loadTexts = async () => {
    if (!ScreenDetector?.getTexts) return;
    try {
      const value = await ScreenDetector.getTexts();
      const parsed = JSON.parse(value || '[]');
      setTexts(Array.isArray(parsed) ? parsed : []);
    } catch (e) { showError(e.message); }
  };
  const saveTexts = async (next) => {
    setTexts(next);
    try { if (ScreenDetector?.saveTexts) await ScreenDetector.saveTexts(JSON.stringify(next)); } catch (e) { showError(e.message); }
  };
  const captureImage = async () => {
    if (!ScreenDetector?.startTemplateCapture) { showError('Le module de capture Android est indisponible.'); return; }
    try { await ScreenDetector.startTemplateCapture({ name: newImageName.trim() || `Image ${templates.length + 1}` }); }
    catch (e) { showError(e.message); }
  };
  const renameImage = async (item, name) => {
    const next = templates.map((current) => current.id === item.id ? { ...current, name } : current);
    setTemplates(next);
    try { if (ScreenDetector?.renameTemplate) await ScreenDetector.renameTemplate(item.id, name); } catch (e) { showError(e.message); }
  };
  const addText = () => {
    const title = newTextTitle.trim();
    const value = newTextValue.trim();
    if (!title || !value) { Alert.alert('Texte incomplet', 'Saisissez le titre et le texte à rechercher.'); return; }
    saveTexts([{ id: makeId(), title, text: value }, ...texts]);
    setNewTextTitle('');
    setNewTextValue('');
  };
  const deleteText = (item) => Alert.alert('Supprimer le texte ?', item.title, [
    { text: 'Annuler', style: 'cancel' },
    { text: 'Supprimer', style: 'destructive', onPress: () => saveTexts(texts.filter((current) => current.id !== item.id)) },
  ]);
  const deleteImage = (item) => Alert.alert('Supprimer l’image ?', item.name, [
    { text: 'Annuler', style: 'cancel' },
    { text: 'Supprimer', style: 'destructive', onPress: async () => {
      try { if (ScreenDetector?.deleteTemplate) await ScreenDetector.deleteTemplate(item.id); } catch (e) { showError(e.message); }
      setTemplates((current) => current.filter((currentItem) => currentItem.id !== item.id));
    } },
  ]);
  const openTask = (task) => { setSelectedTaskId(task.id); setTaskScript(task.script || ''); };
  const addTask = () => {
    const task = { id: `task-${Date.now()}`, name: `Tâche ${tasks.length + 1}`, script: '' };
    setTasks((current) => [...current, task]);
    openTask(task);
  };
  const renameTask = (taskId, name) => {
    setTasks((current) => current.map((task) => task.id === taskId ? { ...task, name } : task));
  };
  const closeTaskEditor = () => {
    setTasks((current) => current.map((task) => task.id === selectedTaskId ? { ...task, script: taskScript } : task));
    setSelectedTaskId(null);
  };
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (selectedTaskId) {
        closeTaskEditor();
        return true;
      }
      if (page !== 'home') {
        setPage('home');
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [page, selectedTaskId, taskScript]);

  const Header = ({ title, subtitle, onBack }) => (
    <View style={styles.header}><TouchableOpacity onPress={onBack || (() => setPage('home'))}><Text style={styles.back}>‹</Text></TouchableOpacity><View style={styles.headerText}><Text style={styles.title}>{title}</Text><Text style={styles.subtitle}>{subtitle}</Text></View></View>
  );

  const renderHome = () => (
    <View style={styles.home}><Text style={styles.brand}>MACRORIFY</Text><Text style={styles.homeSubtitle}>Choisissez une liste</Text><TouchableOpacity style={styles.homeButton} onPress={() => setPage('images')}><Text style={styles.homeButtonText}>LISTE DES IMAGES</Text></TouchableOpacity><TouchableOpacity style={[styles.homeButton, styles.textButton]} onPress={() => setPage('texts')}><Text style={styles.homeButtonText}>LISTE DES TEXTES</Text></TouchableOpacity><TouchableOpacity style={[styles.homeButton, styles.taskButton]} onPress={() => setPage('tasks')}><Text style={styles.homeButtonText}>LISTE DES TACHES</Text></TouchableOpacity></View>
  );

  const renderImages = () => (
    <ScrollView contentContainerStyle={styles.content}><Header title="LISTE DES IMAGES" subtitle="Images modèles enregistrées" /><View style={styles.addPanel}><TextInput value={newImageName} onChangeText={setNewImageName} style={styles.input} placeholder="Nom de la nouvelle image" placeholderTextColor="#64748b" /><TouchableOpacity style={styles.addButton} onPress={captureImage}><Text style={styles.buttonText}>＋ Capturer une image</Text></TouchableOpacity></View>{templates.length === 0 && <Text style={styles.empty}>Aucune image enregistrée.</Text>}{templates.map((item) => <View key={item.id} style={styles.imageRow}>{item.previewUri || item.uri ? <Image source={{ uri: item.previewUri || item.uri }} style={styles.preview} /> : <View style={[styles.preview, styles.previewEmpty]}><Text style={styles.previewEmptyText}>Aperçu</Text></View>}<TextInput value={item.name || ''} onChangeText={(name) => renameImage(item, name)} style={styles.nameInput} placeholder="Nom de l’image" placeholderTextColor="#64748b" /><TouchableOpacity onPress={() => deleteImage(item)}><Text style={styles.delete}>×</Text></TouchableOpacity></View>)}</ScrollView>
  );

  const renderTexts = () => (
    <ScrollView contentContainerStyle={styles.content}><Header title="LISTE DES TEXTES" subtitle="Textes personnalisés enregistrés" /><View style={styles.addPanel}><TextInput value={newTextTitle} onChangeText={setNewTextTitle} style={styles.input} placeholder="Titre du texte" placeholderTextColor="#64748b" /><TextInput value={newTextValue} onChangeText={setNewTextValue} style={styles.input} placeholder="Texte à rechercher" placeholderTextColor="#64748b" /><TouchableOpacity style={styles.addButton} onPress={addText}><Text style={styles.buttonText}>＋ Ajouter un texte</Text></TouchableOpacity></View>{texts.length === 0 && <Text style={styles.empty}>Aucun texte enregistré.</Text>}{texts.map((item) => <View key={item.id} style={styles.textRow}><View style={styles.textIcon}><Text style={styles.textIconLabel}>T</Text></View><Text style={styles.textTitle}>{item.title} = {item.text}</Text><TouchableOpacity onPress={() => deleteText(item)}><Text style={styles.delete}>×</Text></TouchableOpacity></View>)}</ScrollView>
  );

  const renderTasks = () => (
    <ScrollView contentContainerStyle={styles.content}>{selectedTaskId ? <><Header title={tasks.find((task) => task.id === selectedTaskId)?.name || 'TACHE'} subtitle="Éditeur du script de la tâche" onBack={closeTaskEditor} /><View style={styles.taskEditor}><Text style={styles.editorLabel}>SCRIPT DE LA TACHE</Text><TextInput value={taskScript} onChangeText={setTaskScript} style={styles.scriptInput} placeholder="Éditez ici le script de votre tâche..." placeholderTextColor="#64748b" multiline textAlignVertical="top" /><TouchableOpacity style={styles.addButton} onPress={closeTaskEditor}><Text style={styles.buttonText}>← Retour à la liste des tâches</Text></TouchableOpacity></View></> : <><Header title="LISTE DES TACHES" subtitle="Tâches enregistrées" /><TouchableOpacity style={styles.addButton} onPress={addTask}><Text style={styles.buttonText}>＋ Ajouter une tâche</Text></TouchableOpacity>{tasks.map((task) => <View key={task.id} style={styles.taskRow}><View style={styles.taskIcon}><Text style={styles.taskIconLabel}>✓</Text></View><TextInput value={task.name} onChangeText={(name) => renameTask(task.id, name)} style={styles.taskNameInput} placeholder="Nom de la tâche" placeholderTextColor="#64748b" /><TouchableOpacity onPress={() => openTask(task)}><Text style={styles.taskArrow}>›</Text></TouchableOpacity></View>)}</>}</ScrollView>
  );

  return <SafeAreaView style={styles.safeArea}><StatusBar barStyle="light-content" backgroundColor="#0b1220" />{page === 'home' ? renderHome() : page === 'images' ? renderImages() : page === 'tasks' ? renderTasks() : renderTexts()}{error ? <Text style={styles.error}>{error}</Text> : null}</SafeAreaView>;
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#0b1220' }, home: { flex: 1, justifyContent: 'center', padding: 24 }, brand: { color: '#f8fafc', fontSize: 30, fontWeight: '800', textAlign: 'center' }, homeSubtitle: { color: '#94a3b8', textAlign: 'center', marginTop: 8, marginBottom: 34 }, homeButton: { backgroundColor: '#2563eb', borderRadius: 12, paddingVertical: 18, alignItems: 'center', marginBottom: 14 }, textButton: { backgroundColor: '#475569' }, taskButton: { backgroundColor: '#0f766e' }, homeButtonText: { color: '#fff', fontSize: 16, fontWeight: '800' }, content: { padding: 16, paddingBottom: 40 }, header: { flexDirection: 'row', alignItems: 'center', marginBottom: 20 }, back: { color: '#38bdf8', fontSize: 42, lineHeight: 42, paddingRight: 10 }, headerText: { flex: 1 }, title: { color: '#f8fafc', fontSize: 24, fontWeight: '800' }, subtitle: { color: '#94a3b8', fontSize: 13, marginTop: 5 }, addPanel: { backgroundColor: '#111c31', borderColor: '#263653', borderWidth: 1, borderRadius: 12, padding: 13, marginBottom: 16 }, input: { backgroundColor: '#0b1220', borderColor: '#334155', borderWidth: 1, borderRadius: 8, color: '#f8fafc', paddingHorizontal: 12, paddingVertical: 11, marginBottom: 9 }, addButton: { backgroundColor: '#2563eb', borderRadius: 8, paddingVertical: 13, alignItems: 'center' }, taskEditor: { backgroundColor: '#111c31', borderColor: '#263653', borderWidth: 1, borderRadius: 12, padding: 13 }, editorLabel: { color: '#7dd3fc', fontSize: 13, fontWeight: '800', marginBottom: 10 }, scriptInput: { minHeight: 300, backgroundColor: '#0b1220', borderColor: '#334155', borderWidth: 1, borderRadius: 8, color: '#f8fafc', padding: 12, fontSize: 15, lineHeight: 22 }, taskRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#111c31', borderColor: '#263653', borderWidth: 1, borderRadius: 12, padding: 15, marginTop: 10 }, taskIcon: { width: 36, height: 36, borderRadius: 9, backgroundColor: '#064e3b', alignItems: 'center', justifyContent: 'center', marginRight: 12 }, taskIconLabel: { color: '#6ee7b7', fontSize: 18, fontWeight: '800' }, taskNameInput: { flex: 1, color: '#f8fafc', fontSize: 15, borderBottomColor: '#38bdf8', borderBottomWidth: 1, marginRight: 12, paddingVertical: 6 }, taskArrow: { color: '#38bdf8', fontSize: 28, paddingHorizontal: 4 }, buttonText: { color: '#fff', fontWeight: '800' }, imageRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#111c31', borderColor: '#263653', borderWidth: 1, borderRadius: 12, padding: 10, marginBottom: 10 }, preview: { width: 70, height: 70, borderRadius: 8, backgroundColor: '#020617' }, previewEmpty: { alignItems: 'center', justifyContent: 'center' }, previewEmptyText: { color: '#64748b', fontSize: 11 }, nameInput: { flex: 1, color: '#f8fafc', borderBottomColor: '#38bdf8', borderBottomWidth: 1, marginHorizontal: 12, paddingVertical: 8 }, textRow: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#111c31', borderColor: '#263653', borderWidth: 1, borderRadius: 12, padding: 15, marginBottom: 10 }, textIcon: { width: 36, height: 36, borderRadius: 9, backgroundColor: '#16365a', alignItems: 'center', justifyContent: 'center', marginRight: 12 }, textIconLabel: { color: '#7dd3fc', fontSize: 21, fontWeight: '800' }, textTitle: { flex: 1, color: '#f8fafc', fontSize: 14, fontWeight: '700' }, delete: { color: '#fb7185', fontSize: 27, paddingLeft: 10 }, empty: { color: '#94a3b8', textAlign: 'center', marginTop: 35 }, error: { position: 'absolute', bottom: 8, left: 16, right: 16, color: '#fda4af', textAlign: 'center' },
});
