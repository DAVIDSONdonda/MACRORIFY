import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  Image,
  NativeEventEmitter,
  NativeModules,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

/**
 * Module Android attendu.
 *
 * Ce module doit être implémenté en Kotlin pour fournir :
 * - l’autorisation MediaProjection ;
 * - la fenêtre flottante au-dessus des autres applications ;
 * - la capture d’une image modèle ;
 * - la capture de la zone de recherche ;
 * - la détection et le clic automatique ;
 * - la sauvegarde locale des modèles.
 */
const { ScreenDetector } = NativeModules;
const detectorEvents = ScreenDetector
  ? new NativeEventEmitter(ScreenDetector)
  : null;

const DEFAULT_THRESHOLD = 0.8;
const DEFAULT_DELAY_MS = 1000;

export default function App() {
  const [templates, setTemplates] = useState([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState(null);
  const [templateName, setTemplateName] = useState('');
  const [targetText, setTargetText] = useState('');
  const [threshold, setThreshold] = useState('80');
  const [delay, setDelay] = useState(String(DEFAULT_DELAY_MS));
  const [isDetecting, setIsDetecting] = useState(false);
  const [lastDetection, setLastDetection] = useState(null);
  const [nativeReady, setNativeReady] = useState(Boolean(ScreenDetector));

  const subscriptionsRef = useRef([]);

  const selectedTemplate = useMemo(
    () => templates.find((item) => item.id === selectedTemplateId) || null,
    [templates, selectedTemplateId]
  );

  useEffect(() => {
    loadTemplates();

    if (!detectorEvents) return undefined;

    subscriptionsRef.current = [
      detectorEvents.addListener('templateSaved', handleTemplateSaved),
      detectorEvents.addListener('templatesLoaded', handleTemplatesLoaded),
      detectorEvents.addListener('detectionResult', handleDetectionResult),
      detectorEvents.addListener('detectionStarted', () => setIsDetecting(true)),
      detectorEvents.addListener('detectionStopped', () => setIsDetecting(false)),
      detectorEvents.addListener('detectorError', handleNativeError),
    ];

    return () => {
      subscriptionsRef.current.forEach((subscription) => subscription.remove());
      subscriptionsRef.current = [];
    };
  }, []);

  const showNativeUnavailable = () => {
    Alert.alert(
      'Module Android requis',
      'La capture au-dessus des autres applications nécessite le module natif Kotlin ScreenDetector. App.js est prêt à communiquer avec ce module, mais il doit encore être ajouté au projet Android.'
    );
  };

  const loadTemplates = async () => {
    if (!ScreenDetector?.getTemplates) return;

    try {
      const savedTemplates = await ScreenDetector.getTemplates();
      handleTemplatesLoaded({ templates: savedTemplates || [] });
    } catch (error) {
      handleNativeError({ message: error.message });
    }
  };

  const handleTemplatesLoaded = ({ templates: savedTemplates = [] }) => {
    setTemplates(savedTemplates);
    setSelectedTemplateId((currentId) => {
      if (currentId && savedTemplates.some((item) => item.id === currentId)) {
        return currentId;
      }
      return savedTemplates[0]?.id || null;
    });
  };

  const handleTemplateSaved = ({ template }) => {
    if (!template) return;
    setTemplates((current) => {
      const withoutOldVersion = current.filter((item) => item.id !== template.id);
      return [template, ...withoutOldVersion];
    });
    setSelectedTemplateId(template.id);
    setTemplateName('');
  };

  const handleDetectionResult = (result) => {
    setLastDetection(result);
  };

  const handleNativeError = ({ message }) => {
    Alert.alert('Erreur Android', message || 'Une erreur inconnue est survenue.');
  };

  const requireNativeModule = () => {
    if (!ScreenDetector) {
      showNativeUnavailable();
      return false;
    }
    return true;
  };

  const captureTemplate = async () => {
    if (!requireNativeModule() || !ScreenDetector.startTemplateCapture) return;

    const name = templateName.trim() || `Image ${templates.length + 1}`;

    try {
      await ScreenDetector.startTemplateCapture({ name });
    } catch (error) {
      handleNativeError({ message: error.message });
    }
  };

  const captureSearchRegion = async () => {
    if (!requireNativeModule() || !ScreenDetector.startSearchRegionCapture) return;

    try {
      await ScreenDetector.startSearchRegionCapture();
      Alert.alert(
        'Zone enregistrée',
        'La zone de recherche a été sauvegardée pour la détection.'
      );
    } catch (error) {
      handleNativeError({ message: error.message });
    }
  };

  const startDetection = async () => {
    const requestedText = targetText.trim();
    if (!selectedTemplate && !requestedText) {
      Alert.alert('Détection non configurée', 'Sélectionnez une image ou saisissez le texte à détecter.');
      return;
    }

    if (!requireNativeModule() || !ScreenDetector.startDetection) return;

    const parsedThreshold = Number(threshold) / 100;
    const parsedDelay = Number(delay);

    if (!Number.isFinite(parsedThreshold) || parsedThreshold < 0.5 || parsedThreshold > 1) {
      Alert.alert('Seuil invalide', 'Utilisez une valeur entre 50 et 100 %.');
      return;
    }

    if (!Number.isFinite(parsedDelay) || parsedDelay < 100) {
      Alert.alert('Délai invalide', 'Le délai doit être supérieur ou égal à 100 ms.');
      return;
    }

    try {
      setLastDetection(null);
      await ScreenDetector.startDetection({
        templateId: selectedTemplate?.id || '',
        targetText: requestedText,
        threshold: parsedThreshold,
        delayMs: parsedDelay,
        clickOnMatch: true,
      });
      setIsDetecting(true);
    } catch (error) {
      handleNativeError({ message: error.message });
    }
  };

  const stopDetection = async () => {
    if (!ScreenDetector?.stopDetection) {
      setIsDetecting(false);
      return;
    }

    try {
      await ScreenDetector.stopDetection();
      setIsDetecting(false);
    } catch (error) {
      handleNativeError({ message: error.message });
    }
  };

  const openAccessibilitySettings = async () => {
    if (!ScreenDetector?.openAccessibilitySettings) {
      showNativeUnavailable();
      return;
    }
    try {
      await ScreenDetector.openAccessibilitySettings();
    } catch (error) {
      handleNativeError({ message: error.message });
    }
  };

  const deleteTemplate = (template) => {
    Alert.alert(
      'Supprimer cette image ?',
      `L’image « ${template.name} » sera supprimée de l’application.`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Supprimer',
          style: 'destructive',
          onPress: async () => {
            try {
              if (ScreenDetector?.deleteTemplate) {
                await ScreenDetector.deleteTemplate(template.id);
              }
              const remaining = templates.filter((item) => item.id !== template.id);
              setTemplates(remaining);
              if (selectedTemplateId === template.id) {
                setSelectedTemplateId(remaining[0]?.id || null);
              }
            } catch (error) {
              handleNativeError({ message: error.message });
            }
          },
        },
      ]
    );
  };

  const renderTemplate = ({ item }) => {
    const selected = item.id === selectedTemplateId;

    return (
      <TouchableOpacity
        style={[styles.templateCard, selected && styles.templateCardSelected]}
        onPress={() => setSelectedTemplateId(item.id)}
      >
        {item.previewUri || item.uri ? (
          <Image source={{ uri: item.previewUri || item.uri }} style={styles.preview} />
        ) : (
          <View style={[styles.preview, styles.previewEmpty]}>
            <Text style={styles.previewEmptyText}>Aperçu</Text>
          </View>
        )}

        <View style={styles.templateInfo}>
          <Text style={styles.templateName} numberOfLines={1}>{item.name}</Text>
          <Text style={styles.templateMeta}>
            {item.width && item.height ? `${item.width} × ${item.height}` : 'Image enregistrée'}
          </Text>
          <Text style={[styles.selectedLabel, selected && styles.selectedLabelActive]}>
            {selected ? 'Sélectionnée' : 'Toucher pour sélectionner'}
          </Text>
        </View>

        <TouchableOpacity style={styles.deleteButton} onPress={() => deleteTemplate(item)}>
          <Text style={styles.deleteButtonText}>Suppr.</Text>
        </TouchableOpacity>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle="light-content" backgroundColor="#0b1220" />
      <FlatList
        data={templates}
        keyExtractor={(item) => String(item.id)}
        renderItem={renderTemplate}
        contentContainerStyle={styles.content}
        ListHeaderComponent={(
          <>
            <View style={styles.header}>
              <View>
                <Text style={styles.title}>Image Detector</Text>
                <Text style={styles.subtitle}>Détection Android en temps réel</Text>
              </View>
              <View style={[styles.statusDot, nativeReady ? styles.statusReady : styles.statusMissing]} />
            </View>

            <View style={styles.panel}>
              <Text style={styles.sectionTitle}>1. Enregistrer une image modèle</Text>
              <TextInput
                value={templateName}
                onChangeText={setTemplateName}
                placeholder="Nom de l’image, par exemple Bouton rouge"
                placeholderTextColor="#64748b"
                style={styles.input}
              />
              <TouchableOpacity style={styles.primaryButton} onPress={captureTemplate}>
                <Text style={styles.buttonText}>Extraire avec la boîte flottante</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.panel}>
              <Text style={styles.sectionTitle}>2. Définir la zone de recherche</Text>
              <Text style={styles.helpText}>
                Une boîte redimensionnable apparaîtra au-dessus des applications.
              </Text>
              <TouchableOpacity style={styles.secondaryButton} onPress={captureSearchRegion}>
                <Text style={styles.buttonText}>Choisir la zone de recherche</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.panel}>
              <Text style={styles.sectionTitle}>3. Détection</Text>
              <View style={styles.settingsRow}>
                <View style={styles.settingItem}>
                  <Text style={styles.settingLabel}>Seuil (%)</Text>
                  <TextInput
                    value={threshold}
                    onChangeText={setThreshold}
                    keyboardType="numeric"
                    style={styles.smallInput}
                  />
                </View>
                <View style={styles.settingItem}>
                  <Text style={styles.settingLabel}>Délai (ms)</Text>
                  <TextInput
                    value={delay}
                    onChangeText={setDelay}
                    keyboardType="numeric"
                    style={styles.smallInput}
                  />
                </View>
              </View>
              <TextInput
                value={targetText}
                onChangeText={setTargetText}
                placeholder="Texte à détecter, par exemple Continuer"
                placeholderTextColor="#64748b"
                style={styles.input}
              />
              <Text style={styles.helpText}>
                Si ce champ est rempli, le texte sera recherché dans la zone sélectionnée.
              </Text>

              <TouchableOpacity
                style={[styles.playButton, isDetecting && styles.stopButton]}
                onPress={isDetecting ? stopDetection : startDetection}
              >
                <Text style={styles.playIcon}>{isDetecting ? '■' : '▶'}</Text>
                <Text style={styles.buttonText}>
                  {isDetecting ? 'Arrêter la détection' : 'Lancer la détection'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity style={styles.secondaryButton} onPress={openAccessibilitySettings}>
                <Text style={styles.buttonText}>Activer les clics Android</Text>
              </TouchableOpacity>

              {lastDetection && (
                <View style={styles.resultBox}>
                  <Text style={styles.resultTitle}>Dernière détection</Text>
                  <Text style={styles.resultText}>
                    {lastDetection.found
                      ? (lastDetection.text ? `Texte trouvé : ${lastDetection.text}` : 'Image trouvée')
                      : (lastDetection.text ? `Texte non trouvé : ${lastDetection.text}` : 'Image non trouvée')}
                    {typeof lastDetection.score === 'number'
                      ? ` — ${(lastDetection.score * 100).toFixed(1)} %`
                      : ''}
                  </Text>
                  {lastDetection.x != null && lastDetection.y != null && (
                    <Text style={styles.resultText}>
                      Position : X {Math.round(lastDetection.x)}, Y {Math.round(lastDetection.y)}
                    </Text>
                  )}
                </View>
              )}
            </View>

            <Text style={styles.listTitle}>Images enregistrées ({templates.length})</Text>
            {templates.length === 0 && (
              <View style={styles.emptyBox}>
                <Text style={styles.emptyText}>Aucune image enregistrée.</Text>
                <Text style={styles.emptyHelp}>Utilisez « Extraire avec la boîte flottante » pour commencer.</Text>
              </View>
            )}
          </>
        )}
        ListFooterComponent={<View style={styles.footer} />}
      />

      {isDetecting && (
        <View style={styles.inAppFloatingBar}>
          <Text style={styles.floatingText}>Détection active</Text>
          <TouchableOpacity style={styles.floatingStop} onPress={stopDetection}>
            <Text style={styles.floatingStopText}>■ Arrêter</Text>
          </TouchableOpacity>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#0b1220' },
  content: { padding: 16, paddingBottom: 40 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 },
  title: { color: '#f8fafc', fontSize: 24, fontWeight: '800' },
  subtitle: { color: '#94a3b8', fontSize: 13, marginTop: 4 },
  statusDot: { width: 13, height: 13, borderRadius: 7 },
  statusReady: { backgroundColor: '#22c55e' },
  statusMissing: { backgroundColor: '#f59e0b' },
  panel: { backgroundColor: '#111c31', borderColor: '#263653', borderWidth: 1, borderRadius: 12, padding: 14, marginBottom: 14 },
  sectionTitle: { color: '#e2e8f0', fontSize: 16, fontWeight: '700', marginBottom: 10 },
  helpText: { color: '#94a3b8', fontSize: 13, lineHeight: 19, marginBottom: 10 },
  input: { backgroundColor: '#0b1220', borderColor: '#334155', borderWidth: 1, borderRadius: 8, color: '#f8fafc', paddingHorizontal: 12, paddingVertical: 10, marginBottom: 10 },
  primaryButton: { backgroundColor: '#2563eb', paddingVertical: 13, borderRadius: 8, alignItems: 'center' },
  secondaryButton: { backgroundColor: '#475569', paddingVertical: 13, borderRadius: 8, alignItems: 'center' },
  playButton: { backgroundColor: '#059669', borderRadius: 9, paddingVertical: 15, alignItems: 'center', flexDirection: 'row', justifyContent: 'center', gap: 9 },
  stopButton: { backgroundColor: '#dc2626' },
  playIcon: { color: '#fff', fontSize: 18, fontWeight: '800' },
  buttonText: { color: '#fff', fontWeight: '800', fontSize: 14 },
  settingsRow: { flexDirection: 'row', gap: 12, marginBottom: 12 },
  settingItem: { flex: 1 },
  settingLabel: { color: '#94a3b8', fontSize: 12, marginBottom: 5 },
  smallInput: { backgroundColor: '#0b1220', borderColor: '#334155', borderWidth: 1, borderRadius: 8, color: '#f8fafc', paddingHorizontal: 10, paddingVertical: 9 },
  resultBox: { backgroundColor: '#0f2b25', borderColor: '#10b981', borderWidth: 1, borderRadius: 8, padding: 10, marginTop: 12 },
  resultTitle: { color: '#6ee7b7', fontWeight: '800', marginBottom: 4 },
  resultText: { color: '#d1fae5', fontSize: 13, marginTop: 2 },
  listTitle: { color: '#e2e8f0', fontSize: 18, fontWeight: '800', marginTop: 4, marginBottom: 10 },
  templateCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#111c31', borderColor: '#263653', borderWidth: 1, borderRadius: 10, padding: 9, marginBottom: 9 },
  templateCardSelected: { borderColor: '#38bdf8', backgroundColor: '#10263b' },
  preview: { width: 76, height: 76, borderRadius: 7, backgroundColor: '#020617' },
  previewEmpty: { alignItems: 'center', justifyContent: 'center' },
  previewEmptyText: { color: '#64748b', fontSize: 11 },
  templateInfo: { flex: 1, marginHorizontal: 10 },
  templateName: { color: '#f8fafc', fontSize: 15, fontWeight: '700' },
  templateMeta: { color: '#94a3b8', fontSize: 11, marginTop: 5 },
  selectedLabel: { color: '#64748b', fontSize: 11, marginTop: 7 },
  selectedLabelActive: { color: '#38bdf8', fontWeight: '700' },
  deleteButton: { backgroundColor: '#3f1d2a', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 7 },
  deleteButtonText: { color: '#fda4af', fontSize: 11, fontWeight: '700' },
  emptyBox: { backgroundColor: '#111c31', borderRadius: 10, padding: 18, alignItems: 'center' },
  emptyText: { color: '#cbd5e1', fontWeight: '700' },
  emptyHelp: { color: '#64748b', fontSize: 12, marginTop: 6, textAlign: 'center' },
  inAppFloatingBar: { position: 'absolute', left: 16, right: 16, bottom: 18, backgroundColor: '#1e293b', borderColor: '#38bdf8', borderWidth: 1, borderRadius: 30, paddingVertical: 9, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', elevation: 12 },
  floatingText: { color: '#f8fafc', fontWeight: '700' },
  floatingStop: { backgroundColor: '#dc2626', borderRadius: 20, paddingVertical: 8, paddingHorizontal: 12 },
  floatingStopText: { color: '#fff', fontWeight: '800' },
  footer: { height: 30 },
});
