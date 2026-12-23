import { fetchGameConfig } from "../utils/gameConfigLoader";
import DeckExportMenu from "../components/DeckExportMenu";
import React, { useState, useEffect, useRef } from "react";
import CardPreview from "../components/CardPreview";
import DeckSubmissionFlow from "../components/DeckSubmissionFlow";
import { exportDeckO8c } from "../utils/deckImagePackExport";
import ImageExportFlow from "../components/ImageExportFlow";
import { buildCardPreviewProperties } from "../utils/cardPreviewExtra";
import { startDeckImportFlow } from "../utils/deckImportFlow";
import TextDeckImportFlow from "../components/TextDeckImportFlow";
import ImagePackExportControl from "../components/ImagePackExportControl";
import { getDeckExportModules } from "../utils/exportModules";
import DocumentsControl from "../components/DocumentsControl";
import { buildDeckTextExport } from "../utils/deckTextExport";
import {
  exportDeckOCTGN,
  buildDragonDiceTTSString,
  createSharedDeck,
  updateSharedDeck,
} from "../utils/deckExportHelpers";
import ProxyPdfExportFlow from "../components/ProxyPdfExportFlow";
import PdfDecklistExportFlow from "../components/PdfDecklistExportFlow";
import AppModal from "../components/AppModal";
import {
  addSavedDeckFolder,
  assignSavedDeckToFolder,
  buildSavedDeckFolderView,
  createSavedDeckFolder,
  deleteSavedDeckFolder,
  removeSavedDeckAssignment,
  reorderSavedDeckFolders,
  toggleSavedDeckFolder,
  buildSavedDeckRecord,
  getSavedDeckById,
  getSavedDeckIndexById,
  generateEditToken,
} from "../utils/savedDeckFolders";
import {
  closeModal,
  openMessageModal,
  openInputModal,
  openChoiceModal,
} from "../utils/appModalHelpers";
import SavedDeckLibrary from "../components/SavedDeckLibrary";
import { getDeckRepository, localDeckRepository } from "../decks/repository";
import {
  getUnconsideredLocalDecks,
  mergeLocalDeckImports,
  rememberConsideredLocalDeckIds,
  removeImportedDecksFromLocalLibrary,
} from "../utils/localDeckCloudImport";
import {
  finalizeSavedDeckFlow,
  showLinkResultFlow,
} from "../utils/deckSharingFlow.jsx";

const WORKER_API = "https://tcgbuilder.net/api";

function DeckControls({
  deck,
  cards,
  allCards,
  settings,
  game,
  setDeck,
  selectedCard,
  setGame,
  groupBy,
  octgnOverrides: octgnOverridesProp,
  setOctgnOverrides: setOctgnOverridesProp,
  currentUser,
  accountLoading = false,
}) {
  const [deckName, setDeckName] = useState("");
  const [textImport, setTextImport] = useState(null);
  const deckRepository = React.useMemo(
    () => getDeckRepository({ authenticated: !!currentUser }),
    [currentUser],
  );
  const [savedDecks, setSavedDecks] = useState([]);
  const [savedDeckFolderState, setSavedDeckFolderState] = useState({
    schemaVersion: 1,
    folders: [],
    collapsed: {},
    assignments: {},
    unresolvedAssignments: {},
  });
  const [savedLibraryLoading, setSavedLibraryLoading] = useState(true);
  const [savedLibraryError, setSavedLibraryError] = useState("");
  const savedDecksRef = useRef(savedDecks);
  const savedDeckFolderStateRef = useRef(savedDeckFolderState);
  const [modalState, setModalState] = useState({
    open: false,
    title: "",
    message: "",
    inputValue: "",
    inputPlaceholder: "",
    showInput: false,
    actions: [],
  });
  const [openVersionsMenu, setOpenVersionsMenu] = useState(null);
  const localImportPromptedRef = useRef("");

  const [activeSavedDeckId, setActiveSavedDeckId] = useState(null);
  const [sessionShareInfo, setSessionShareInfo] = useState(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef(null);

  const [linkMessage, setLinkMessage] = useState("");
  const [selectedDeckIdx, setSelectedDeckIdx] = useState(null);
  const [dropdownHover, setDropdownHover] = useState(null);
  const [versionsDropdownHover, setVersionsDropdownHover] = useState(null);
  const [currentGroupBy, setCurrentGroupBy] = useState(
    groupBy || (settings.groupOptions && settings.groupOptions[0]) || "Type",
  );

  const [savedDeckDrag, setSavedDeckDrag] = useState(null);
  const [savedDeckFolderDropIndicator, setSavedDeckFolderDropIndicator] =
    useState(null);

  const pdfDecklistRef = useRef(null);
  const proxyPdfRef = useRef(null);
  const [generatingPDF, setGeneratingPDF] = useState(false);
  const deckSubmissionRef = useRef(null);
  const imageExportRef = useRef(null);

  useEffect(() => {
    if (openVersionsMenu == null) return;

    function handleClickAway() {
      setOpenVersionsMenu(null);
    }

    window.addEventListener("click", handleClickAway);
    return () => window.removeEventListener("click", handleClickAway);
  }, [openVersionsMenu]);

  useEffect(() => {
    if (groupBy) setCurrentGroupBy(groupBy);
  }, [groupBy]);

  // --- OCTGN sections for grouping if needed ---
  const [octgnSections, setOctgnSections] = useState(null);
  const [octgnDefaultSection, setOctgnDefaultSection] = useState(null);
  const [panelIgnoreSections, setPanelIgnoreSections] = useState([]);
  useEffect(() => {
    if (!settings.octgnExport) {
      setOctgnSections(null);
      setOctgnDefaultSection(null);
      setPanelIgnoreSections([]);
      return;
    }

    let cancelled = false;

    async function fetchSections() {
      try {
        let baseUrl = import.meta.env.BASE_URL || "";
        if (baseUrl.endsWith("/")) baseUrl = baseUrl.slice(0, -1);

        const url = `${baseUrl}/games/${settings.gameName}/octgn.json`;
        const resp = await fetchGameConfig(settings.gameName, "octgn.json");

        if (!resp.ok) throw new Error("OCTGN config not found");

        const json = await resp.json();

        if (!cancelled) {
          setOctgnSections(json.sections || []);
          setOctgnDefaultSection(json.defaultSection || null);
          setPanelIgnoreSections(json.panelIgnoreSections || []);
        }
      } catch {
        if (!cancelled) {
          setOctgnSections([]);
          setOctgnDefaultSection(null);
          setPanelIgnoreSections([]);
        }
      }
    }

    fetchSections();

    return () => {
      cancelled = true;
    };
  }, [settings.gameName, settings.octgnExport]);

  // --- OCTGN overrides state ---
  const [internalOctgnOverrides, setInternalOctgnOverrides] = useState({});
  const octgnOverrides =
    octgnOverridesProp !== undefined
      ? octgnOverridesProp
      : internalOctgnOverrides;
  const setOctgnOverrides =
    setOctgnOverridesProp !== undefined
      ? setOctgnOverridesProp
      : setInternalOctgnOverrides;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("deck");
    const gameName = params.get("game");

    if (!code) return;

    if (gameName && typeof setGame === "function" && gameName !== game) {
      setGame(gameName);
      return;
    }
    if (!cards || cards.length === 0) return;
    if (Object.keys(deck).length > 0) {
      openChoiceModal(setModalState, {
        title: "Load Shared Deck",
        message:
          "You are about to load a shared deck. This will overwrite your current progress.",
        actions: [
          {
            label: "Cancel",
            onClick: () => {
              params.delete("deck");
              window.history.replaceState(
                {},
                "",
                window.location.pathname +
                  (params.toString() ? "?" + params.toString() : ""),
              );
            },
          },
          {
            label: "Load Shared Deck",
            primary: true,
            onClick: async () => {
              try {
                const r = await fetch(`${WORKER_API}/deck/${code}`);
                if (!r.ok) throw new Error("Deck not found");
                const deckObj = await r.json();

                const nextDeck =
                  deckObj?.versions?.current || deckObj?.deck || deckObj;
                const nextName =
                  typeof deckObj?.name === "string" ? deckObj.name : "";

                setDeck(nextDeck);
                setDeckName(nextName);
                setActiveSavedDeckId(null);
                setSessionShareInfo(null);
                setOpenVersionsMenu(null);

                params.delete("deck");
                window.history.replaceState(
                  {},
                  "",
                  window.location.pathname +
                    (params.toString() ? "?" + params.toString() : ""),
                );
              } catch {
                openMessageModal(
                  setModalState,
                  "Shared Deck",
                  "This deck code could not be loaded.",
                );
              }
            },
          },
        ],
      });
      return;
    }

    (async () => {
      try {
        const r = await fetch(`${WORKER_API}/deck/${code}`);
        if (!r.ok) throw new Error("Deck not found");
        const deckObj = await r.json();

        const nextDeck = deckObj?.versions?.current || deckObj?.deck || deckObj;
        const nextName = typeof deckObj?.name === "string" ? deckObj.name : "";

        setDeck(nextDeck);
        setDeckName(nextName);
        setActiveSavedDeckId(null);
        setSessionShareInfo(null);
        setOpenVersionsMenu(null);

        params.delete("deck");
        window.history.replaceState(
          {},
          "",
          window.location.pathname +
            (params.toString() ? "?" + params.toString() : ""),
        );
      } catch {
        openMessageModal(
          setModalState,
          "Shared Deck",
          "This deck code could not be loaded.",
        );
      }
    })();
    // eslint-disable-next-line
  }, [game, cards]);


  function askLocalDeckConflict(localDeck, cloudDeck) {
    return new Promise((resolve) => {
      openChoiceModal(setModalState, {
        title: "Deck ID Conflict",
        message:
          `The local deck “${localDeck.name}” has the same ID as the cloud deck “${cloudDeck.name}.”\n\n` +
          "How would you like to handle this deck?",
        actions: [
          {
            label: "Yes, overwrite cloud deck",
            primary: true,
            onClick: () => resolve("overwrite"),
          },
          {
            label: "No, create a new copy",
            onClick: () => resolve("copy"),
          },
          {
            label: "Do not import",
            onClick: () => resolve("skip"),
          },
        ],
      });
    });
  }

  async function removeImportedLocalCopies(imported) {
    try {
      const latestLocalLibrary = await localDeckRepository.loadLibrary(game);
      const nextLocalLibrary = removeImportedDecksFromLocalLibrary(
        latestLocalLibrary,
        imported.map((entry) => entry.localId),
      );
      await localDeckRepository.saveLibrary(game, nextLocalLibrary);
      openMessageModal(
        setModalState,
        "Local Copies Removed",
        "The imported decks are now stored only in your account.",
      );
    } catch (error) {
      console.error("Unable to remove imported local decks", error);
      openMessageModal(
        setModalState,
        "Unable to Remove Local Copies",
        "The decks were imported successfully, but their local copies could not be removed.",
      );
    }
  }

  async function runLocalDeckImport(localLibrary, cloudLibrary, candidateDecks) {
    const candidateIds = new Set(candidateDecks.map((deck) => deck.id));
    const decisions = new Map();

    for (const localDeck of candidateDecks) {
      const cloudDeck = (cloudLibrary?.decks || []).find(
        (deck) => deck.id === localDeck.id,
      );
      if (cloudDeck) {
        decisions.set(
          localDeck.id,
          await askLocalDeckConflict(localDeck, cloudDeck),
        );
      } else {
        decisions.set(localDeck.id, "import");
      }
    }

    const candidateLibrary = {
      ...localLibrary,
      decks: (localLibrary?.decks || []).filter((deck) => candidateIds.has(deck.id)),
    };
    const result = mergeLocalDeckImports({
      cloudLibrary,
      localLibrary: candidateLibrary,
      decisions,
    });

    if (!result.imported.length) {
      rememberConsideredLocalDeckIds(game, currentUser, result.consideredIds);
      openMessageModal(
        setModalState,
        "No Decks Imported",
        "No local decks were imported.",
      );
      return;
    }

    try {
      const savedLibrary = await deckRepository.saveLibrary(game, result.library);
      const nextDecks = Array.isArray(savedLibrary?.decks)
        ? savedLibrary.decks
        : result.library.decks;
      const nextFolderState =
        savedLibrary?.folderState || result.library.folderState;

      savedDecksRef.current = nextDecks;
      savedDeckFolderStateRef.current = nextFolderState;
      setSavedDecks(nextDecks);
      setSavedDeckFolderState(nextFolderState);
      setSavedLibraryError("");
      rememberConsideredLocalDeckIds(game, currentUser, result.consideredIds);

      const importedList = result.imported
        .map((entry) => `• ${entry.cloudName}`)
        .join("\n");
      openChoiceModal(setModalState, {
        title: "Import Complete",
        message:
          `The following decks were imported:\n\n${importedList}\n\n` +
          "Would you like to remove them from local storage and leave them stored only in your account?",
        actions: [
          {
            label: "Remove Local Copies",
            primary: true,
            onClick: () => removeImportedLocalCopies(result.imported),
          },
          {
            label: "Keep Local Copies",
          },
        ],
      });
    } catch (error) {
      console.error("Unable to import local decks", error);
      openMessageModal(
        setModalState,
        "Import Failed",
        "The local decks could not be saved to your account. No local decks were removed.",
      );
    }
  }

  async function maybePromptForLocalDeckImport(cloudLibrary) {
    if (!currentUser) return;

    const promptKey = `${game}:${currentUser?.displayName || "account"}`;
    if (localImportPromptedRef.current === promptKey) return;
    localImportPromptedRef.current = promptKey;

    try {
      const localLibrary = await localDeckRepository.loadLibrary(game);
      const candidates = getUnconsideredLocalDecks(
        localLibrary?.decks,
        game,
        currentUser,
      );
      if (!candidates.length) return;

      const deckList = candidates.map((deck) => `• ${deck.name}`).join("\n");
      openChoiceModal(setModalState, {
        title: "Import Local Decks",
        message:
          `We found ${candidates.length} deck${candidates.length === 1 ? "" : "s"} saved locally on this device:\n\n${deckList}\n\n` +
          "Would you like to import them into your account?",
        actions: [
          {
            label: "Import",
            primary: true,
            onClick: () => runLocalDeckImport(localLibrary, cloudLibrary, candidates),
          },
          {
            label: "Not Now",
          },
        ],
      });
    } catch (error) {
      console.error("Unable to inspect local decks for import", error);
    }
  }

  useEffect(() => {
    if (accountLoading) return undefined;

    let cancelled = false;
    setSavedLibraryLoading(true);
    setSavedLibraryError("");

    (async () => {
      try {
        const nextLibrary = await deckRepository.loadLibrary(game);
        if (cancelled) return;

        const nextDecks = Array.isArray(nextLibrary?.decks)
          ? nextLibrary.decks
          : [];
        const nextFolderState = nextLibrary?.folderState || {
          schemaVersion: 1,
          folders: [],
          collapsed: {},
          assignments: {},
          unresolvedAssignments: {},
        };

        savedDecksRef.current = nextDecks;
        savedDeckFolderStateRef.current = nextFolderState;
        setSavedDecks(nextDecks);
        setSavedDeckFolderState(nextFolderState);
        setActiveSavedDeckId(null);
        setSessionShareInfo(null);
        setOpenVersionsMenu(null);

        if (currentUser) {
          void maybePromptForLocalDeckImport({
            decks: nextDecks,
            folderState: nextFolderState,
          });
        }
      } catch (error) {
        if (cancelled) return;
        console.error("Unable to load saved deck library", error);
        setSavedLibraryError(
          error?.status === 401
            ? "Your account session expired. Please sign in again."
            : "Unable to load your saved deck library.",
        );
      } finally {
        if (!cancelled) setSavedLibraryLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [accountLoading, deckRepository, game]);

  useEffect(() => {
    function handleClick(event) {
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(event.target)
      ) {
        setExportMenuOpen(false);
      }
    }
    if (exportMenuOpen) {
      document.addEventListener("mousedown", handleClick);
    }
    return () => document.removeEventListener("mousedown", handleClick);
  }, [exportMenuOpen]);

  const savedDeckFolderView = React.useMemo(
    () => buildSavedDeckFolderView(savedDecks, savedDeckFolderState),
    [savedDecks, savedDeckFolderState],
  );

  function saveCompleteLibrary(nextDecks, nextFolderState) {
    savedDecksRef.current = nextDecks;
    savedDeckFolderStateRef.current = nextFolderState;
    setSavedDecks(nextDecks);
    setSavedDeckFolderState(nextFolderState);
    setSavedLibraryError("");

    deckRepository
      .saveLibrary(game, {
        decks: nextDecks,
        folderState: nextFolderState,
      })
      .catch((error) => {
        console.error("Unable to save deck library", error);
        setSavedLibraryError(
          error?.status === 401
            ? "Your account session expired. Please sign in again."
            : "Your deck library could not be saved.",
        );
      });
  }

  function persistSavedDecks(nextDecks) {
    saveCompleteLibrary(nextDecks, savedDeckFolderStateRef.current);
  }

  function persistSavedDeckFolderState(nextState) {
    saveCompleteLibrary(savedDecksRef.current, nextState);
  }

  function updateSavedDeckFolderState(updater) {
    const nextState =
      typeof updater === "function" ? updater(savedDeckFolderState) : updater;
    persistSavedDeckFolderState(nextState);
  }

  function upsertCurrentDeckAsSaved({
    name,
    deckValue = deck,
    shareCode,
    editToken,
    sourceId = activeSavedDeckId,
  }) {
    const currentIndex =
      sourceId != null ? getSavedDeckIndexById(savedDecks, sourceId) : -1;
    const targetIndex = savedDecks.findIndex((d) => d.name === name);
    const record = buildSavedDeckRecord(name, deckValue, {
      id: currentIndex !== -1 ? savedDecks[currentIndex]?.id : undefined,
      shareCode,
      editToken,
    });

    if (currentIndex !== -1) {
      if (targetIndex !== -1 && targetIndex !== currentIndex) {
        openMessageModal(
          setModalState,
          "Name Already Exists",
          `A saved deck named "${name}" already exists. Please choose a different name.`,
        );
        return false;
      }

      const nextDecks = savedDecks.map((d, i) =>
        i === currentIndex ? record : d,
      );
      persistSavedDecks(nextDecks);
      setActiveSavedDeckId(record.id);
      return true;
    }

    if (targetIndex !== -1) {
      if (currentIndex === -1 || targetIndex !== currentIndex) {
        openMessageModal(
          setModalState,
          "Name Already Exists",
          `A saved deck named "${name}" already exists. Please choose a different name.`,
        );
        return false;
      }

      const nextDecks = savedDecks.map((d, i) =>
        i === targetIndex ? record : d,
      );
      persistSavedDecks(nextDecks);
      setActiveSavedDeckId(record.id);
      return true;
    }

    const nextDecks = [...savedDecks, record];
    persistSavedDecks(nextDecks);
    setActiveSavedDeckId(record.id);
    return true;
  }

  async function createFirstSharedDeck({
    saveLocallyFirst,
    nameOverride,
    sourceNameOverride,
  }) {
    let name = (nameOverride || deckName || "").trim();
    if (!name) {
      openInputModal(setModalState, {
        title: "Deck Name",
        message: "Enter a name for this deck.",
        inputPlaceholder: "Deck name",
        confirmLabel: "Continue",
        onConfirm: async (enteredName) => {
          await createFirstSharedDeck({
            saveLocallyFirst,
            nameOverride: enteredName,
            sourceNameOverride,
          });
        },
      });
      return;
    }
    setDeckName(name);

    const editToken = generateEditToken();
    const result = await createSharedDeck({
      deck,
      game,
      name,
      editToken,
    });

    if (!result.code) {
      showLinkResultFlow({
        result,
        setLinkMessage,
      });
      return;
    }

    if (saveLocallyFirst) {
      const saved = upsertCurrentDeckAsSaved({
        name,
        shareCode: result.code,
        editToken,
        sourceName: sourceNameOverride,
      });

      if (!saved) {
        setSessionShareInfo({
          shareCode: result.code,
          editToken,
          name,
        });
        showLinkResultFlow({
          result,
          successMessage:
            "Shareable link copied to clipboard! The deck was shared, but it was not saved locally because that name already exists.",
          setLinkMessage,
        });
        return;
      }

      setSessionShareInfo(null);
      showLinkResultFlow({
        result,
        setLinkMessage,
      });
      return;
    }

    setSessionShareInfo({
      shareCode: result.code,
      editToken,
      name,
    });
    showLinkResultFlow({
      result,
      successMessage:
        "Shareable link copied to clipboard! Save this deck before leaving if you want to update this link later.",
      setLinkMessage,
    });
  }

  async function handleShareLinkWithName(name) {
    const savedRecord =
      activeSavedDeckId != null
        ? getSavedDeckById(savedDecks, activeSavedDeckId)
        : null;

    const ownedShare =
      (savedRecord?.shareCode && savedRecord?.editToken
        ? {
            shareCode: savedRecord.shareCode,
            editToken: savedRecord.editToken,
            name: savedRecord.name,
          }
        : null) || sessionShareInfo;

    if (ownedShare?.shareCode && ownedShare?.editToken) {
      openChoiceModal(setModalState, {
        title: "Shared Deck",
        message: `This deck has already been shared as "${ownedShare.name || name}".\n\nChoose whether to update the existing shared deck or create a new one.`,
        actions: [
          {
            label: "Cancel",
            onClick: () => {},
          },
          {
            label: "Save New Deck",
            onClick: async () => {
              openInputModal(setModalState, {
                title: "New Deck Name",
                message: "Enter a name for the new shared deck.",
                initialValue: `${name} (copy)`,
                inputPlaceholder: "Deck name",
                confirmLabel: "Continue",
                onConfirm: async (newName) => {
                  if (savedRecord) {
                    openChoiceModal(setModalState, {
                      title: "Save New Deck",
                      message: `Do you want to save "${newName}" locally as a separate deck before sharing?`,
                      actions: [
                        {
                          label: "Cancel",
                          onClick: () => {},
                        },
                        {
                          label: "Share Without Saving Locally",
                          onClick: async () => {
                            await createFirstSharedDeck({
                              saveLocallyFirst: false,
                              nameOverride: newName,
                              sourceNameOverride: null,
                            });
                          },
                        },
                        {
                          label: "Save Locally and Share",
                          primary: true,
                          onClick: async () => {
                            await createFirstSharedDeck({
                              saveLocallyFirst: true,
                              nameOverride: newName,
                              sourceNameOverride: null,
                            });
                          },
                        },
                      ],
                    });
                    return;
                  }

                  await createFirstSharedDeck({
                    saveLocallyFirst: false,
                    nameOverride: newName,
                    sourceNameOverride: null,
                  });
                },
              });
            },
          },
          {
            label: "Update Deck",
            primary: true,
            onClick: async () => {
              const result = await updateSharedDeck({
                code: ownedShare.shareCode,
                deck,
                game,
                name,
                editToken: ownedShare.editToken,
              });

              if (result.code && savedRecord) {
                const saved = upsertCurrentDeckAsSaved({
                  name,
                  shareCode: result.code,
                  editToken: ownedShare.editToken,
                });

                if (!saved) {
                  setSessionShareInfo({
                    shareCode: result.code,
                    editToken: ownedShare.editToken,
                    name,
                  });
                  showLinkResultFlow({
                    result,
                    successMessage:
                      "Shared deck updated and link copied to clipboard! The shared deck was updated, but it was not saved locally because that name already exists.",
                    setLinkMessage,
                  });
                  return;
                }

                setSessionShareInfo(null);
              } else if (result.code) {
                setSessionShareInfo({
                  shareCode: result.code,
                  editToken: ownedShare.editToken,
                  name,
                });
              }

              showLinkResultFlow({
                result,
                successMessage:
                  "Shared deck updated and link copied to clipboard!",
                setLinkMessage,
              });
            },
          },
        ],
      });
      return;
    }

    if (!savedRecord) {
      openChoiceModal(setModalState, {
        title: "Share Unsaved Deck",
        message:
          "This deck has not been saved locally yet.\n\nYou can share it now, but saving it will let you update this same link later.",
        actions: [
          {
            label: "Cancel",
            onClick: () => {},
          },
          {
            label: "Share Without Saving",
            onClick: async () => {
              await createFirstSharedDeck({
                saveLocallyFirst: false,
                nameOverride: name,
              });
            },
          },
          {
            label: "Save and Share",
            primary: true,
            onClick: async () => {
              await createFirstSharedDeck({
                saveLocallyFirst: true,
                nameOverride: name,
              });
            },
          },
        ],
      });
      return;
    }

    const editToken = generateEditToken();
    const result = await createSharedDeck({
      deck,
      game,
      name,
      editToken,
    });

    if (result.code) {
      const saved = upsertCurrentDeckAsSaved({
        name,
        shareCode: result.code,
        editToken,
      });

      if (!saved) {
        setSessionShareInfo({
          shareCode: result.code,
          editToken,
          name,
        });
        showLinkResultFlow({
          result,
          successMessage:
            "Shareable link copied to clipboard! The deck was shared, but it was not saved locally because that name already exists.",
          setLinkMessage,
        });
        return;
      }

      setSessionShareInfo(null);
    }

    showLinkResultFlow({
      result,
      setLinkMessage,
    });
  }

  async function handleShareLink() {
    let name = (deckName || "").trim();
    if (!name) {
      openInputModal(setModalState, {
        title: "Deck Name",
        message: "Enter a name for this deck.",
        inputPlaceholder: "Deck name",
        confirmLabel: "Continue",
        onConfirm: async (enteredName) => {
          setDeckName(enteredName);
          await handleShareLinkWithName(enteredName);
        },
      });
      return;
    }

    await handleShareLinkWithName(name);
  }

  async function saveDeckWithName(name) {
    const currentSavedRecord =
      activeSavedDeckId != null
        ? getSavedDeckById(savedDecks, activeSavedDeckId)
        : null;

    const sessionCode = sessionShareInfo?.shareCode;
    const sessionToken = sessionShareInfo?.editToken;

    const currentIndex =
      activeSavedDeckId != null
        ? getSavedDeckIndexById(savedDecks, activeSavedDeckId)
        : -1;

    const targetIndex = savedDecks.findIndex((d) => d.name === name);

    if (currentIndex !== -1) {
      if (targetIndex !== -1 && targetIndex !== currentIndex) {
        openMessageModal(
          setModalState,
          "Name Already Exists",
          `A deck named "${name}" already exists. Please choose a different name.`,
        );
        return;
      }

      const oldName = savedDecks[currentIndex]?.name;
      const shareCode = currentSavedRecord?.shareCode || sessionCode;
      const editToken = currentSavedRecord?.editToken || sessionToken;

      const updatedRecord = buildSavedDeckRecord(name, deck, {
        id: currentSavedRecord?.id,
        shareCode,
        editToken,
      });

      const nextDecks = savedDecks.map((d, i) =>
        i === currentIndex ? updatedRecord : d,
      );

      setDeckName(name);

      await finalizeSavedDeckFlow({
        nextDecks,
        savedName: name,
        shareCode,
        editToken,
        localOnlyMessage: "Deck saved.",
        persistSavedDecks,
        activeDeckId: updatedRecord.id,
        setActiveSavedDeckId,
        sessionShareInfo,
        setSessionShareInfo,
        updateSharedDeck,
        deck,
        game,
        openMessageModal: (title, message) =>
          openMessageModal(setModalState, title, message),
      });
      return;
    }

    if (targetIndex !== -1) {
      openChoiceModal(setModalState, {
        title: "Deck Name Already Exists",
        message: `A deck named "${name}" already exists.\n\nChoose whether to overwrite it or save this deck under a new name.`,
        actions: [
          {
            label: "Cancel",
            onClick: () => {},
          },
          {
            label: "Save with New Name",
            onClick: () => {
              openInputModal(setModalState, {
                title: "New Deck Name",
                message: "Enter a new deck name.",
                initialValue: `${name} (copy)`,
                inputPlaceholder: "Deck name",
                confirmLabel: "Save",
                onConfirm: async (newName) => {
                  if (savedDecks.some((d) => d.name === newName)) {
                    openMessageModal(
                      setModalState,
                      "Name Already Exists",
                      "A deck with that name already exists. Please choose another name.",
                    );
                    return;
                  }

                  const shareCode = sessionCode;
                  const editToken = sessionToken;

                  const nextDecks = [
                    ...savedDecks,
                    buildSavedDeckRecord(newName, deck, {
                      shareCode,
                      editToken,
                    }),
                  ];

                  setDeckName(newName);

                  await finalizeSavedDeckFlow({
                    nextDecks,
                    savedName: newName,
                    shareCode,
                    editToken,
                    localOnlyMessage: "Deck saved with new name.",
                    persistSavedDecks,
                    activeDeckId: nextDecks[nextDecks.length - 1].id,
                    setActiveSavedDeckId,
                    sessionShareInfo,
                    setSessionShareInfo,
                    updateSharedDeck,
                    deck,
                    game,
                    openMessageModal: (title, message) =>
                      openMessageModal(setModalState, title, message),
                  });
                },
              });
            },
          },
          {
            label: "Overwrite Existing Deck",
            primary: true,
            onClick: async () => {
              const existingRecord = savedDecks[targetIndex];
              const shareCode = existingRecord?.shareCode || sessionCode;
              const editToken = existingRecord?.editToken || sessionToken;

              const updatedRecord = buildSavedDeckRecord(name, deck, {
                id: existingRecord?.id,
                shareCode,
                editToken,
              });

              const nextDecks = savedDecks.map((d, i) =>
                i === targetIndex ? updatedRecord : d,
              );

              setDeckName(name);

              await finalizeSavedDeckFlow({
                nextDecks,
                savedName: name,
                shareCode,
                editToken,
                localOnlyMessage: "Deck overwritten.",
                persistSavedDecks,
                activeDeckId: updatedRecord.id,
                setActiveSavedDeckId,
                sessionShareInfo,
                setSessionShareInfo,
                updateSharedDeck,
                deck,
                game,
                openMessageModal: (title, message) =>
                  openMessageModal(setModalState, title, message),
              });
            },
          },
        ],
      });
      return;
    }
    const shareCode = currentSavedRecord?.shareCode || sessionCode;
    const editToken = currentSavedRecord?.editToken || sessionToken;

    const nextDecks = [
      ...savedDecks,
      buildSavedDeckRecord(name, deck, {
        shareCode,
        editToken,
      }),
    ];

    setDeckName(name);

    await finalizeSavedDeckFlow({
      nextDecks,
      savedName: name,
      shareCode,
      editToken,
      localOnlyMessage: "Deck saved.",
      persistSavedDecks,
      activeDeckId: nextDecks[nextDecks.length - 1].id,
      setActiveSavedDeckId,
      sessionShareInfo,
      setSessionShareInfo,
      updateSharedDeck,
      deck,
      game,
      openMessageModal: (title, message) =>
        openMessageModal(setModalState, title, message),
    });
  }

  async function saveDeck() {
    if (!deckName) {
      openInputModal(setModalState, {
        title: "Deck Name",
        message: "Enter a name for this deck.",
        inputPlaceholder: "Deck name",
        confirmLabel: "Save",
        onConfirm: async (enteredName) => {
          setDeckName(enteredName);
          await saveDeckWithName(enteredName);
        },
      });
      return;
    }

    await saveDeckWithName(deckName);
  }

  async function loadSavedDeckVersion(savedDeck, versionKey) {
    if (!savedDeck?.shareCode) {
      openMessageModal(
        setModalState,
        "Versions",
        "This deck does not have a shared version history yet.",
      );
      return;
    }

    try {
      const resp = await fetch(
        `${WORKER_API}/deck/${encodeURIComponent(savedDeck.shareCode)}`,
      );

      if (!resp.ok) {
        const text = await resp.text();
        throw new Error(`Server returned ${resp.status}: ${text}`);
      }

      const deckObj = await resp.json();

      // Legacy shared decks do not have versions.
      if (!deckObj?.versions) {
        if (versionKey !== "current") {
          openMessageModal(
            setModalState,
            "Versions",
            "This shared deck is a legacy deck and does not have Previous or Original versions.",
          );
          return;
        }

        const nextDeck = deckObj?.deck || deckObj;
        setDeck(nextDeck);
        setDeckName(savedDeck.name || deckObj?.name || "");
        setActiveSavedDeckId(savedDeck.id);
        setSessionShareInfo(null);
        setOpenVersionsMenu(null);
        return;
      }

      const selectedVersion = deckObj.versions?.[versionKey];

      if (!selectedVersion) {
        openMessageModal(
          setModalState,
          "Versions",
          `The ${versionKey} version is not available for this deck.`,
        );
        return;
      }

      setDeck(selectedVersion);
      setDeckName(savedDeck.name || deckObj?.name || "");
      setActiveSavedDeckId(savedDeck.id);
      setSessionShareInfo(null);
      setOpenVersionsMenu(null);
    } catch (e) {
      openMessageModal(
        setModalState,
        "Versions",
        `Could not load deck version.\n\n${e.message || "Unknown error"}`,
      );
    }
  }

  function loadDeck(idx) {
    const doLoad = () => {
      setDeck(savedDecks[idx].deck);
      setDeckName(savedDecks[idx].name);
      setActiveSavedDeckId(savedDecks[idx].id);
      setSessionShareInfo(null);
      setOpenVersionsMenu(null);
    };

    if (Object.keys(deck).length === 0) {
      doLoad();
      return;
    }

    openChoiceModal(setModalState, {
      title: "Load Saved Deck",
      message: "All current progress will be lost.",
      actions: [
        {
          label: "Cancel",
          onClick: () => {},
        },
        {
          label: "Load Deck",
          primary: true,
          onClick: doLoad,
        },
      ],
    });
  }

  function deleteDeck(idx) {
    openChoiceModal(setModalState, {
      title: "Delete Deck",
      message: `Are you sure you want to delete ${savedDecks[idx].name}?`,
      actions: [
        {
          label: "Cancel",
          onClick: () => {},
        },
        {
          label: "Delete",
          primary: true,
          onClick: () => {
            const deckToDelete = savedDecks[idx];
            const newDecks = savedDecks.filter((_, i) => i !== idx);
            const nextFolderState = deckToDelete?.id
              ? removeSavedDeckAssignment(
                  savedDeckFolderStateRef.current,
                  deckToDelete.id,
                )
              : savedDeckFolderStateRef.current;
            saveCompleteLibrary(newDecks, nextFolderState);
          },
        },
      ],
    });
  }

  function promptCreateSavedDeckFolder() {
    openInputModal(setModalState, {
      title: "Create Folder",
      message: "Enter a folder name.",
      inputPlaceholder: "Folder name",
      confirmLabel: "Create",
      onConfirm: (folderName) => {
        const folder = createSavedDeckFolder(folderName);
        if (!folder) return;

        if (
          savedDeckFolderState.folders.some((item) => item.name === folder.name)
        ) {
          openMessageModal(
            setModalState,
            "Folder Already Exists",
            "A saved deck folder with that name already exists.",
          );
          return;
        }

        updateSavedDeckFolderState((current) =>
          addSavedDeckFolder(current, folder),
        );
      },
    });
  }

  function handleDeleteSavedDeckFolder(folderId, folderName) {
    openChoiceModal(setModalState, {
      title: "Delete Folder",
      message: `Delete folder "${folderName}"?\n\nDecks inside it will become unfoldered.`,
      actions: [
        {
          label: "Cancel",
          onClick: () => {},
        },
        {
          label: "Delete Folder",
          primary: true,
          onClick: () => {
            updateSavedDeckFolderState((current) =>
              deleteSavedDeckFolder(current, folderId),
            );
          },
        },
      ],
    });
  }

  function handleSavedDeckDragStart(e, deckId) {
    e.stopPropagation();
    setSavedDeckDrag({ type: "deck", deckId });
  }

  function handleSavedDeckDragEnd() {
    setSavedDeckDrag(null);
    setSavedDeckFolderDropIndicator(null);
  }

  function moveSavedDeckToFolder(targetFolderId = null) {
    if (!savedDeckDrag || savedDeckDrag.type !== "deck") return;
    updateSavedDeckFolderState((current) =>
      assignSavedDeckToFolder(current, savedDeckDrag.deckId, targetFolderId),
    );
    setSavedDeckDrag(null);
  }

  function handleToggleSavedDeckFolder(folderId) {
    updateSavedDeckFolderState((current) =>
      toggleSavedDeckFolder(current, folderId),
    );
  }

  function handleSavedDeckFolderDrop(targetFolderId) {
    if (savedDeckDrag?.type === "folder") {
      const draggedFolderId = savedDeckDrag.folderId;
      const indicator = savedDeckFolderDropIndicator;
      const position =
        indicator?.folderId === targetFolderId ? indicator.position : "above";

      if (!draggedFolderId || draggedFolderId === targetFolderId) {
        setSavedDeckDrag(null);
        setSavedDeckFolderDropIndicator(null);
        return;
      }

      updateSavedDeckFolderState((current) =>
        reorderSavedDeckFolders(
          current,
          draggedFolderId,
          targetFolderId,
          position,
        ),
      );

      setSavedDeckDrag(null);
      setSavedDeckFolderDropIndicator(null);
      return;
    }

    if (savedDeckDrag?.type === "deck") {
      setSavedDeckFolderDropIndicator(null);
    }

    moveSavedDeckToFolder(targetFolderId);
  }

  function handleSavedDeckRootDrop() {
    if (!savedDeckDrag || savedDeckDrag.type !== "deck") return;
    setSavedDeckFolderDropIndicator(null);
    moveSavedDeckToFolder(null);
  }

  function handleSavedDeckFolderDragOver(e, folderId) {
    if (savedDeckDrag?.type !== "folder") return;

    e.preventDefault();
    e.stopPropagation();

    const rect = e.currentTarget.getBoundingClientRect();
    const midpoint = rect.top + rect.height / 2;
    const position = e.clientY < midpoint ? "above" : "below";

    setSavedDeckFolderDropIndicator({ folderId, position });
  }

  function handleSavedDeckFolderDragStart(folderId) {
    setSavedDeckDrag({ type: "folder", folderId });
  }

  async function handleDragonDiceTTSExport() {
    const ttsString = buildDragonDiceTTSString(deck, cards);

    if (!ttsString) {
      openMessageModal(
        setModalState,
        "Tabletop Simulator Export",
        "No valid cards found to export.",
      );
      return;
    }

    let copied = false;

    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(ttsString);
        copied = true;
      }
    } catch (e) {
      console.warn("Could not copy TTS export to clipboard:", e);
    }

    openMessageModal(
      setModalState,
      copied ? "Tabletop Simulator Export Copied" : "Tabletop Simulator Export",
      copied
        ? `Copied to clipboard:\n\n${ttsString}`
        : `Could not automatically copy to clipboard. You can manually copy this:\n\n${ttsString}`,
    );
  }
  
  function sanitizeFileName(value, fallback = "deck") {
  const cleaned = String(value || "")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "")
    .replace(/\s+/g, " ");

  return cleaned || fallback;
}

function downloadTextFile(filename, text) {
  const blob = new Blob([text], {
    type: "text/plain;charset=utf-8",
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  URL.revokeObjectURL(url);
}

function handleDeckTextExport() {
  const text = buildDeckTextExport({
    deck,
    cards,
    settings,
    octgnOverrides,
  });

  if (!text.trim()) {
    openMessageModal(
      setModalState,
      "Text Export",
      "No valid cards found to export.",
    );
    return;
  }

  const filename = `${sanitizeFileName(deckName, "deck")}.txt`;
  downloadTextFile(filename, text);
}
  

  async function exportDeck(format) {
    setExportMenuOpen(false);
    const flatDeck = {};
    Object.entries(deck).forEach(([cardId, entry]) => {
      flatDeck[cardId] = entry.count || 0;
    });

    if (format === "OCTGN") {
      await exportDeckOCTGN(
        deck,
        cards,
        settings,
        deckName,
        octgnOverrides,
        currentGroupBy,
        (title, message) => openMessageModal(setModalState, title, message),
      );
    } else if (format === "DRAGON_DICE_TTS") {
      await handleDragonDiceTTSExport();
    } else if (format === "LINK") {
      await handleShareLink();
    }
  }

  function clearDeck() {
    if (Object.keys(deck).length === 0) return;

    openChoiceModal(setModalState, {
      title: "Clear Deck",
      message:
        "Are you sure you want to clear the current deck? This cannot be undone.",
      actions: [
        {
          label: "Cancel",
          onClick: () => {},
        },
        {
          label: "Clear Deck",
          primary: true,
          onClick: () => {
            setDeck({});
            setOctgnOverrides({});
            setActiveSavedDeckId(null);
            setSessionShareInfo(null);
            setOpenVersionsMenu(null);
          },
        },
      ],
    });
  }

  function importDeck() {
    openChoiceModal(setModalState, {
      title: "Import Deck",
      message: "Choose how to import your deck.",
      actions: [
        { label: "Cancel", onClick: () => {} },
        { label: "From File", onClick: importDeckFile },
        { label: "From Text", primary: true, onClick: () => setTextImport({ text: "" }) },
      ],
    });
  }

  function importDeckFile() {
    startDeckImportFlow({
      deck,
      cards,
      game,
      setDeck,
      setOctgnOverrides,
      setDeckName,
      onTextFile: (text) => setTextImport({ text }),
      setActiveSavedDeckName: setActiveSavedDeckId,
      setSessionShareInfo,
      setOpenVersionsMenu,
      openMessageModal: (title, message) =>
        openMessageModal(setModalState, title, message),
      openChoiceModal: (config) => openChoiceModal(setModalState, config),
    });
  }

  const buttonClass = "main-button";
  const dropdownButtonClass = "dropdown-button";
  const dropdownButtonHoverClass = "dropdown-button-hover";
  const deckNameInputClass = "deck-name-input";
  const deckControlsGridClass = "deck-controls-grid";
  const linkMessageClass = "link-message";
  const listSelectedClass = "selected-list-item";

  const deckExportModules = React.useMemo(
    () => getDeckExportModules(settings),
    [settings],
  );

  const selectedCardObj = cards.find((c) => c.id === selectedCard);

const deckExportActions = {
  decklistImage: () => imageExportRef.current?.open(),
  proxyPdf: () => proxyPdfRef.current?.open(),
  deckText: () => handleDeckTextExport(),
  shareLink: () => exportDeck("LINK"),
  deckSubmit: () => deckSubmissionRef.current?.open(),
  octgn: () => exportDeck("OCTGN"),
  tabletopSimulator: () => exportDeck("DRAGON_DICE_TTS"),
  decklistPdf: () => pdfDecklistRef.current?.open(),
};

  return (
    <>
      <section className="deck-controls flex-col-center">
        <div className={deckControlsGridClass}>
          <input
            type="text"
            placeholder="Deck name"
            value={deckName}
            onChange={(e) => setDeckName(e.target.value)}
            className={deckNameInputClass}
          />
          <button className={buttonClass} onClick={saveDeck}>
            Save
          </button>
          <DeckExportMenu settings={settings} actions={deckExportActions} buttonClass={buttonClass}>
            {linkMessage && <div className={linkMessageClass}>{linkMessage}</div>}
            {generatingPDF && <div className={linkMessageClass}>PDF Generating, Please Wait...</div>}
          </DeckExportMenu>
          <button className={buttonClass} onClick={clearDeck}>
            Clear
          </button>
          <button className={buttonClass} onClick={importDeck}>
            Import
          </button>

          <ImagePackExportControl
            settings={settings}
            cards={cards}
            allCards={allCards}
            exportDeckO8c={exportDeckO8c}
            game={game}
            buttonClass={buttonClass}
          />
		  <DocumentsControl
			  settings={settings}
			  game={game}
			  buttonClass={buttonClass}
			  dropdownButtonClass={dropdownButtonClass}
			  dropdownButtonHoverClass={dropdownButtonHoverClass}
			/>
        </div>

        <div style={{ width: "220px", marginBottom: "1em" }}>
          <CardPreview
            card={selectedCardObj}
            game={game}
            extraData={buildCardPreviewProperties(selectedCardObj, settings)}
            disableFlipCardButton={!!settings?.disableFlipCardButton}
            useGridImageForPreview={!!settings?.useGridImageForPreview}
          />
        </div>
        {savedLibraryLoading && (
          <div style={{ marginBottom: "0.75em", opacity: 0.8 }}>
            Loading {currentUser ? "cloud" : "local"} saved decks...
          </div>
        )}
        {savedLibraryError && (
          <div style={{ marginBottom: "0.75em", color: "crimson" }}>
            {savedLibraryError}
          </div>
        )}
        <SavedDeckLibrary
          savedDeckFolderView={{
            ...savedDeckFolderView,
            allDecks: savedDecks,
          }}
          savedDeckDrag={savedDeckDrag}
          savedDeckFolderDropIndicator={savedDeckFolderDropIndicator}
          selectedDeckIdx={selectedDeckIdx}
          openVersionsMenu={openVersionsMenu}
          versionsDropdownHover={versionsDropdownHover}
          setSelectedDeckIdx={setSelectedDeckIdx}
          setOpenVersionsMenu={setOpenVersionsMenu}
          setVersionsDropdownHover={setVersionsDropdownHover}
          setSavedDeckFolderDropIndicator={setSavedDeckFolderDropIndicator}
          handleSavedDeckFolderDrop={handleSavedDeckFolderDrop}
          handleSavedDeckRootDrop={handleSavedDeckRootDrop}
          handleSavedDeckFolderDragStart={handleSavedDeckFolderDragStart}
          handleSavedDeckFolderDragOver={handleSavedDeckFolderDragOver}
          handleSavedDeckDragStart={handleSavedDeckDragStart}
          handleSavedDeckDragEnd={handleSavedDeckDragEnd}
          handleToggleSavedDeckFolder={handleToggleSavedDeckFolder}
          handleDeleteSavedDeckFolder={handleDeleteSavedDeckFolder}
          loadDeck={loadDeck}
          deleteDeck={deleteDeck}
          loadSavedDeckVersion={loadSavedDeckVersion}
          promptCreateSavedDeckFolder={promptCreateSavedDeckFolder}
          buttonClass={buttonClass}
          dropdownButtonClass={dropdownButtonClass}
          dropdownButtonHoverClass={dropdownButtonHoverClass}
          listSelectedClass={listSelectedClass}
        />
        <ImageExportFlow
          ref={imageExportRef}
          deck={deck}
          cards={cards}
          settings={settings}
          deckName={deckName}
          game={game}
          shareCode={(activeSavedDeckId != null ? getSavedDeckById(savedDecks, activeSavedDeckId)?.shareCode : null) || sessionShareInfo?.shareCode}
          octgnOverrides={octgnOverrides}
          octgnSections={octgnSections}
          octgnDefaultSection={octgnDefaultSection}
          panelIgnoreSections={panelIgnoreSections}
          onBeforeOpen={() => {
            setDropdownHover(null);
            setExportMenuOpen(false);
          }}
        />
        <ProxyPdfExportFlow
          ref={proxyPdfRef}
          deck={deck}
          cards={cards}
          settings={settings}
          deckName={deckName}
          game={game}
          octgnSections={octgnSections}
          octgnDefaultSection={octgnDefaultSection}
          panelIgnoreSections={panelIgnoreSections}
          onGeneratingChange={setGeneratingPDF}
          onBeforeOpen={() => {
            setDropdownHover(null);
            setExportMenuOpen(false);
          }}
        />
        <DeckSubmissionFlow
          ref={deckSubmissionRef}
          deck={deck}
          cards={cards}
          game={game}
          deckName={deckName}
		  settings={settings}
          buttonClass={buttonClass}
          deckNameInputClass={deckNameInputClass}
          hideTriggerButton={true}
          onBeforeOpen={() => {
            setDropdownHover(null);
            setExportMenuOpen(false);
          }}
        />
        <PdfDecklistExportFlow
          ref={pdfDecklistRef}
          deck={deck}
          cards={cards}
          settings={settings}
          game={game}
          deckName={deckName}
          hideTriggerButton={true}
          onBeforeOpen={() => {
            setDropdownHover(null);
            setExportMenuOpen(false);
          }}
        />
      </section>
      <TextDeckImportFlow
        open={textImport !== null}
        initialText={textImport?.text || ""}
        cards={cards}
        game={game}
        settings={settings}
        hasCurrentDeck={Object.keys(deck).length > 0}
        onClose={() => setTextImport(null)}
        onImport={(importedDeck, importedName) => {
          setDeck(importedDeck);
          setDeckName(importedName);
          setOctgnOverrides({});
          setActiveSavedDeckId(null);
          setSessionShareInfo(null);
          setOpenVersionsMenu(null);
          setTextImport(null);
        }}
      />
      <AppModal
        open={modalState.open}
        title={modalState.title}
        message={modalState.message}
        inputValue={modalState.inputValue}
        inputPlaceholder={modalState.inputPlaceholder}
        autoFocusInput={modalState.showInput}
        onInputChange={
          modalState.showInput
            ? (value) =>
                setModalState((prev) => ({
                  ...prev,
                  inputValue: value,
                }))
            : undefined
        }
        actions={modalState.actions}
        onClose={() => closeModal(setModalState)}
      />
    </>
  );
}

export default DeckControls;
