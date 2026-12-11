[... earlier output omitted: 1018 lines, 36958 characters dropped from the start ...]
        clearLandscapeExitTimer();
        exitFocusMode();
      } else {
        clearLandscapeExitTimer();
        landscapeExitTimerRef.current = window.setTimeout(() => {
          setLandscapeExitState((prev) => landscapeExitReducer(prev, { type: 'collapse' }).nextState);
        }, LANDSCAPE_EXIT_TIMEOUT_MS);
      }
    } else {
      exitFocusMode();
    }
  };

  // WO-119：電腦專注模式按 Esc 離開（沿用既有 exitFocusMode，判斷見 focusEscape.ts）
  useFocusEscape({ layoutMode, pointer, focusMode, exitFocusMode, isComposingRef });

  const clearPendingComposition = () => {
    pendingOpenAfterCompositionRef.current = false;
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
  };

  const setPendingComposition = () => {
    clearPendingComposition();
    pendingOpenAfterCompositionRef.current = true;
    pendingTimerRef.current = window.setTimeout(() => {
      clearPendingComposition();
    }, COMPOSITION_TIMEOUT_MS);
  };

  useEffect(() => {
    return () => {
      clearPendingComposition();
    };
  }, [chapter.id]);

  const handleButtonPointerDown = (e: React.PointerEvent) => {
    const isTextareaActive = Boolean(
      ref.current && (document.activeElement === ref.current || focused),
    );
    // WO-82：僅查看卡片時焦點與鍵盤留在正文，不讓按鈕搶走
    keepBodyFocusOnPointerDown(ref.current, e);
    const result = handleCardsPointerDown(isComposingRef.current);
    if (result.preventDefault) {
      e.preventDefault();
      setPendingComposition();
      capturedSnapshotRef.current = captureCaretSnapshot(ref.current, true);
    } else {
      capturedSnapshotRef.current = captureCaretSnapshot(ref.current, isTextareaActive);
    }
  };

  const openCards = () => {
    if (pendingOpenAfterCompositionRef.current) return;
    setLocalCardJump(null);
    onClearCardJump?.();
    const snapshot =
      capturedSnapshotRef.current ?? captureCaretSnapshot(ref.current, focused);
    capturedSnapshotRef.current = null;
    caretSnapshotRef.current = snapshot;
    setIsCardsOpen(true);
    openPanel('right');
    revealCaretWhenPanelReady();
  };

  // WO-146：點「看這張卡」打開抽屜並停在該卡（兩處掛載點皆支援）。
  // 效能硬性要求：不新增 measureCaret 呼叫（含間接透過 revealCaretWhenPanelReady／revealCaretAbovePanel）。
  const handleOpenAutocompleteCard = ({
    categoryId,
    cardId,
  }: {
    categoryId: string;
    cardId: string;
  }) => {
    if (focusMode) exitFocusMode();
    const snapshot = captureCaretSnapshot(ref.current, focused);
    caretSnapshotRef.current = snapshot;
    if (onJumpToCard) {
      onJumpToCard({ categoryId, cardId });
    } else {
      localJumpSeqRef.current += 1;
      setLocalCardJump({ categoryId, cardId, seq: localJumpSeqRef.current });
    }
    setIsCardsOpen(true);
    openPanel('right');
  };

  // WO-88：面板有上滑動畫（約 0.25s）。不能只靠第一幀量測：
  // 第一幀與動畫途中面板位置偏低、遮擋高度會估小。
  // 這裡在第一幀、animationend／getAnimations().finished、約 300ms 保底各量一次；
  // revealCaretAbovePanel 只會往需要的方向補捲（已可見就不動），所以最後一次（最終幾何）為準。
  const revealCaretWhenPanelReady = () => {
    let tries = 0;
    const timers: number[] = [];
    const findPanel = () =>
      document.querySelector<HTMLElement>('[data-testid="writing-cards-drawer"]');
    const apply = (panel: HTMLElement) => {
      const el = ref.current;
      if (!el || !panel.isConnected || panel.dataset.cardEditing === 'true') return;
      try {
        revealCaretAbovePanel(el, panel);
      } catch {
        // 沒有版面計算的環境略過
      }
    };
    const run = () => {
      const panel = findPanel();
      if (!panel) {
        if (tries++ < 5) requestAnimationFrame(run);
        return;
      }
      if (panel.dataset.cardEditing === 'true') return;
      const again = () => apply(panel);
      again();
      panel.addEventListener('animationend', again, { once: true });
      if (typeof panel.getAnimations === 'function') {
        const animations = panel.getAnimations();
        if (animations.length > 0) {
          Promise.all(animations.map((a) => a.finished)).then(again, again);
        }
      }
      timers.push(window.setTimeout(again, 300));
    };
    requestAnimationFrame(run);
  };

  // WO-64：編輯卡片時正文唯讀；開始前先收好組字、記住位置，結束後（完成／取消）游標與鍵盤回正文
  const cardEdit = useSyncExternalStore(subscribeCardEdit, getCardEditSnapshot, getCardEditSnapshot);
  const chapterTitleRef = useRef(chapter.title);
  chapterTitleRef.current = chapter.title;
  useEffect(() => {
    registerBodyPrepare(() => {
      const el = ref.current;
      if (!el) return null;
      const snapshot = captureCaretSnapshot(el, true);
      const caret = el.selectionStart ?? 0;
      caretSnapshotRef.current = snapshot;
      // 失焦會讓還沒送出的注音先送出，之後正文才轉成唯讀
      if (document.activeElement === el) el.blur();
      try {
        revealCaret(el);
      } catch {
        // 沒有版面計算的環境略過
      }
      return writingPlaceLabel(chapterTitleRef.current, el.value, caret);
    });
    return () => registerBodyPrepare(null);
  }, [ref]);
  const seenEndSeq = useRef(cardEdit.endSeq);
  useEffect(() => {
    if (seenEndSeq.current === cardEdit.endSeq) return;
    seenEndSeq.current = cardEdit.endSeq;
    if (cardEdit.endKind === 'body') return;
    // 點正文是落在使用者剛點的位置，不用舊快照蓋掉；其他結束方式回到記住的位置
    restoreCaretSnapshot(ref.current, caretSnapshotRef.current);
    caretSnapshotRef.current = null;
  }, [cardEdit.endSeq, cardEdit.endKind, ref]);

  const closeCards = () => {
    flushCardEdit('close');
    clearPendingComposition();
    setLocalCardJump(null);
    onClearCardJump?.();
    setIsCardsOpen(false);
    closePanel('right');
    restorePanelRoom(ref.current);
    // WO-82：焦點取開啟時的記錄，位置以現在為準（僅查看時使用者可能繼續打字）
    restoreCaretSnapshot(ref.current, snapshotForCardsClose(ref.current, caretSnapshotRef.current));
    caretSnapshotRef.current = null;
    capturedSnapshotRef.current = null;
  };

  const toggleCards = () => {
    if (isCardsOpen || sidePanels.right) {
      closeCards();
    } else {
      openCards();
    }
  };

  // WO-65：從別的分頁回來時面板原本就開著：卡片若有暫存只顯示提示，游標與鍵盤先回正文
  const panelOpenAtEntry = useRef(sidePanels.right);
  useEffect(() => {
    if (!sidePanels.right) panelOpenAtEntry.current = false;
  }, [sidePanels.right]);

  useEffect(() => {
    if (sidePanels.right && !isCardsOpen) {
      setIsCardsOpen(true);
    } else if (!sidePanels.right && isCardsOpen) {
      setIsCardsOpen(false);
    }
  }, [sidePanels.right, isCardsOpen]);

  const placedCursor = useRef<string | null>(null);
  const pendingTrashToastRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !project) return;
    const jumpState = location.state as {
      trashJumpOffset?: number;
      trashJumpEnd?: number;
      trashToast?: string;
    } | null;
    if (placedCursor.current !== chapter.id) {
      placedCursor.current = chapter.id;
      if (typeof jumpState?.trashJumpOffset === 'number') {
        const jumpStart = Math.max(0, Math.min(jumpState.trashJumpOffset, el.value.length));
        const jumpEnd =
          typeof jumpState.trashJumpEnd === 'number'
            ? Math.max(jumpStart, Math.min(jumpState.trashJumpEnd, el.value.length))
            : jumpStart;
        el.setSelectionRange(jumpStart, jumpStart);
        let top = 0;
        try {
          const box = measureCaret(el);
          if (box) top = Math.max(0, box.top - el.clientHeight * 0.35);
        } catch {
          // 沒有版面計算的環境略過
        }
        el.scrollTop = top;
        el.setSelectionRange(jumpEnd, jumpEnd);
        userScrollRef.current = {
          top,
          width: el.clientWidth,
          max: Math.max(0, el.scrollHeight - el.clientHeight),
        };
        settleScrollRef.current = { top, until: Date.now() + 1500 };
        if (typeof jumpState.trashToast === 'string' && jumpState.trashToast) {
          pendingTrashToastRef.current = jumpState.trashToast;
        }
        navigate(location.pathname, { replace: true, state: null });
      } else {
        // WO-65：先用這個裝置記住的位置（同一章才用）；離開前在打字就叫回鍵盤，收著就只放好游標
        const memo = caretToRestore(readWritePlace(projectId), chapter.id, el.value.length);
        if (memo) {
          if (memo.keyboard) {
            try {
              el.focus({ preventScroll: true });
            } catch {
              el.focus();
            }
          }
          el.setSelectionRange(memo.selectionStart, memo.selectionEnd);
          const top = scrollTopToRestore(memo, el.clientWidth, el.scrollHeight - el.clientHeight);
          el.scrollTop = top;
          userScrollRef.current = { top, width: el.clientWidth, max: Math.max(0, el.scrollHeight - el.clientHeight) };
          settleScrollRef.current = { top, until: Date.now() + 1500 };
          const reapply = () => {
            const settle = settleScrollRef.current;
            if (!settle || Date.now() > settle.until || !ref.current) return;
            ref.current.scrollTop = settle.top;
          };
          window.requestAnimationFrame(() => window.requestAnimationFrame(reapply));
          void document.fonts?.ready.then(() => window.requestAnimationFrame(reapply)).catch(() => undefined);
        } else if (project.lastOpenedNodeId === chapter.id) {
          const cursor = Math.max(0, Math.min(project.lastCursor ?? 0, el.value.length));
          el.setSelectionRange(cursor, cursor);
        }
      }
      writePlaceReadyRef.current = true;
      saveWritePlaceRef.current();
    }
    // 字級變了才把游標那一行捲回原來的高度。平常打字不進這裡。
    // 組字中先排隊，不改選取、不改文字。
    if (!bodyFontCaretNeedsScroll(bodyFontScale, el.selectionStart ?? 0)) return;
    handleEditorLayoutChange({
      textarea: el,
      isComposing: isComposingRef.current,
      queue: compositionQueue,
      revealFn: (node) => {
        applyBodyFontCaretAnchor(node, bodyFontScaleRef.current);
      },
    });
  }, [chapter.id, project, bodyFontScale, ref]);

  // WO-138：跨章放回的說明提示待 Workspace 依 pathname 清空舊 toast 後再顯示
  useEffect(() => {
    const message = pendingTrashToastRef.current;
    if (!message) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      pendingTrashToastRef.current = null;
      actions.toast(message);
    });
    return () => {
      cancelled = true;
    };
  }, [chapter.id, actions]);

  useLayoutEffect(() => {
    const textarea = ref.current;
    return () => {
      if (textarea) rememberBodyFontCaret(textarea, bodyFontScaleRef.current);
    };
  }, [ref]);

  useEffect(() => {
    const textarea = ref.current;
    const nodeId = chapter.id;
    let baseline = textarea?.value ?? '';
    let lastKept = baseline;
    let baselineStored = false;
    const keep = () => {
      const content = textarea?.value ?? '';
      const taken = sessionVersions({
        baseline,
        lastKept,
        content,
        baselineStored,
        node: { id: nodeId, title: titleRef.current },
        savedAt: Date.now(),
      });
      lastKept = taken.lastKept;
      baselineStored = taken.baselineStored;
      if (taken.versions.length === 0) return;
      void bookArchive.update(projectId, (archive) => {
        let next = archive;
        for (const version of taken.versions) next = withVersion(next, version);
        return next;
      });
    };
    const timer = window.setInterval(keep, VERSION_INTERVAL_MS);
    return () => {
      window.clearInterval(timer);
      keep();
    };
  }, [chapter.id, projectId, ref]);

  useEffect(() => {
    const savePlace = () => {
      const el = ref.current;
      if (!el) return;
      rememberRef.current(projectId, chapter.id, el.selectionStart ?? 0);
    };
    window.addEventListener('pagehide', savePlace);
    return () => {
      window.removeEventListener('pagehide', savePlace);
      savePlace();
    };
  }, [chapter.id, projectId, ref]);

  // WO-65：游標移動、捲動、關掉頁面、切走（卸載）都記下寫作位置。
  // 鍵盤狀態以「按下當下」為準：按分頁時正文會先失焦，不能因此記成鍵盤收著。
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onPointerDown = () => {
      typingAtPointerRef.current = document.activeElement === el;
      settleScrollRef.current = null;
    };
    const stopSettle = () => {
      settleScrollRef.current = null;
      userActiveAtRef.current = Date.now();
    };
    el.addEventListener('wheel', stopSettle, { passive: true });
    el.addEventListener('touchstart', stopSettle, { passive: true });
    el.addEventListener('touchmove', stopSettle, { passive: true });
    el.addEventListener('keydown', stopSettle);
    el.addEventListener('input', stopSettle);
    el.addEventListener('pointerdown', stopSettle);
    // WO-147 M4：選取一直在變（打字每個字都會動）時，合併成約 500 毫秒記一次，
    // 不每次都讀 scrollHeight 強迫瀏覽器重新排版。離開、失焦、關頁仍會當場記。
    let selectionTimer = 0;
    const onSelection = () => {
      if (document.activeElement !== el || selectionTimer) return;
      selectionTimer = window.setTimeout(() => {
        selectionTimer = 0;
        if (document.activeElement === el) saveWritePlaceRef.current(true);
      }, WRITE_PLACE_SELECTION_MS);
    };
    const onPageHide = () => saveWritePlaceRef.current();
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('selectionchange', onSelection);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      el.removeEventListener('wheel', stopSettle);
      el.removeEventListener('touchstart', stopSettle);
      el.removeEventListener('touchmove', stopSettle);
      el.removeEventListener('keydown', stopSettle);
      el.removeEventListener('input', stopSettle);
      el.removeEventListener('pointerdown', stopSettle);
      document.removeEventListener('selectionchange', onSelection);
      window.clearTimeout(selectionTimer);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [ref]);
  useLayoutEffect(() => {
    const el = ref.current;
    return () => {
      if (!el) return;
      const typing = document.activeElement === el || typingAtPointerRef.current;
      saveWritePlaceRef.current(typing);
    };
  }, [ref]);

  useLayoutEffect(() => {
    if ((keyboardOpen || keyboard.landscape) && ref.current) revealCaret(ref.current);
  }, [keyboardOpen, keyboard.landscape, ref]);

  useLayoutEffect(() => {
    if (prevLayoutModeRef.current !== layoutMode) {
      prevLayoutModeRef.current = layoutMode;
      handleEditorLayoutChange({
        textarea: ref.current,
        isComposing: isComposingRef.current,
        queue: compositionQueue,
        revealFn: revealCaret,
      });
    }
  }, [layoutMode, ref]);

  useLayoutEffect(() => {
    if (prevFocusModeRef.current !== focusMode) {
      prevFocusModeRef.current = focusMode;
      // WO-82：按下當下正文有焦點、切換後卻不在正文，立即叫回（不動選取範圍）
      refocusBodyIfLost(ref.current, Date.now() - bodyHadFocusRef.current < 1000 && bodyHadFocusRef.current > 0);
      bodyHadFocusRef.current = 0;
      handleEditorLayoutChange({
        textarea: ref.current,
        isComposing: isComposingRef.current,
        queue: compositionQueue,
        revealFn: revealCaret,
      });
    }
  }, [focusMode, ref]);

  useEffect(() => {
    if (!focusWriting || didFocusBody.current) return;
    if (focusWritingBody(ref.current)) didFocusBody.current = true;
  }, [focusWriting, chapter.id, ref]);

  function go(id: string | null) {
    if (!id) return;
    flushLiveDraftNow();
    const el = ref.current;
    const text = el?.value ?? chapter.content ?? '';
    const cursor = el?.selectionStart ?? 0;
    actions.commitText(projectId, chapter.id, text);
    actions.rememberPlace(projectId, chapter.id, cursor);
    navigate(`/p/${projectId}/write/${id}`);
  }

  // WO-76 乙段：提示條與頁首提示。專注模式一律只留底線；打字中或鍵盤開著只留底線（寬版除外）。
  const halfWidthNotice =
    halfWidthOn && !focusMode && (halfWidth.result !== null || (halfWidth.count > 0 && !halfWidth.skipped));
  const halfWidthQuiet = halfWidth.typing || keyboardOpen;
  const showHalfWidthStrip = halfWidthNotice && layoutMode === 'phone-portrait' && !halfWidthQuiet;
  const showHalfWidthBadge =
    halfWidthNotice &&
    (layoutMode === 'wide' ||
      ((layoutMode === 'phone-landscape' || layoutMode === 'medium') &&
        !keyboard.landscape &&
        !halfWidthQuiet &&
        !(focused && pointer === 'touch')));

  // WO-142：符號列顯示條件。手指裝置只在正文有焦點時顯示；滑鼠裝置開著就一直顯示；編輯卡片（正文唯讀）時不顯示。
  const showSymbolBar =
    symbolBarEnabled && !cardEdit.editing && (pointer === 'mouse' || focused);
  const handleInsertSymbol = (symbolId: string) => {
    if (isComposingRef.current) {
      actions.toast(SYMBOL_BAR_COMPOSING_TOAST);
      return;
    }
    if (insertSymbol(symbolId) === 'composing') actions.toast(SYMBOL_BAR_COMPOSING_TOAST);
  };

  const isYieldLeft =
    (layoutMode === 'phone-landscape' || layoutMode === 'medium') && sidePanels.left;
  const isYieldRight =
    (layoutMode === 'phone-landscape' || layoutMode === 'medium') &&
    (sidePanels.right || isCardsOpen);

  return (
    <div
      className={[
        keyboardOpen ? 'editor is-keyboard' : 'editor',
        focusMode ? 'is-focus-mode' : '',
        showSymbolBar ? 'has-symbol-bar' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-testid="editor"
      data-trash-open={trashOpen ? 'true' : undefined}
      data-versions-open={versionsOpen ? 'true' : undefined}
      data-yield={isYieldLeft ? 'left' : isYieldRight ? 'right' : 'none'}
      data-yielding={isYieldLeft ? 'left' : isYieldRight ? 'right' : undefined}
    >
      <HalfWidthOverlay controller={halfWidth} />
      {searchHooks.overlay}
      <button
        type="button"
        className={['focus-exit-button', landscapeExitState.expanded ? 'is-expanded' : '']
          .filter(Boolean)
          .join(' ')}
        aria-label={FOCUS_MODE_EXIT_BUTTON}
        onPointerDown={handleFocusSwitchPointerDown}
        onClick={handleExitClick}
        data-testid="exit-focus-mode"
      >
        {FOCUS_MODE_EXIT_BUTTON}
      </button>
      <header className={staleDays != null || headerHasSubRow ? `topbar has-save-reminder${dictTopbarClass}` : `topbar${dictTopbarClass}`}
      >
        <button
          type="button"
          className="icon-button back-button"
          aria-label={BACK_TO_CHAPTER_TREE_ARIA}
          onClick={() => navigate(`/p/${projectId}/write`)}
          data-testid="back-button"
        >
          <BackIcon />
        </button>
        <button
          type="button"
          className="icon-button topbar-tree-button"
          aria-label={OPEN_CHAPTER_TREE_ARIA}
          onClick={() => togglePanel('left')}
          data-testid="toggle-tree-topbar"
        >
          <ListTreeIcon size={20} />
          <span className="tree-toggle-label">{TREE_DRAWER_BUTTON}</span>
        </button>
        <h1>{chapter.title}</h1>
        {showHalfWidthBadge && layoutMode !== 'wide' && (
          <HalfWidthBadge controller={halfWidth} expandable={layoutMode === 'medium'} />
        )}
        <div className="topbar-stats" data-testid="topbar-stats">
          {/* WO-117：今天字數與暫存狀態只由底下進度條區（一般）或 .focus-bottom-status（專注／橫拿打字）提供，頁首不再產生。 */}
          {showHalfWidthBadge && layoutMode === 'wide' && (
            <HalfWidthBadge controller={halfWidth} expandable />
          )}
        </div>
        {dictVisible && dictWhere === 'topbar' ? (
          <DictButton
            word={dict.word}
            placement="topbar"
            onPointerDown={dict.onPointerDown}
            onPress={dict.onPress}
            onBlur={dict.onButtonBlur}
            onOffline={dictNotice.show}
            testId="dict-button"
          />
        ) : null}
        {search ? (
          <button
            type="button"
            className="search-open-button"
            aria-label={BOOK_SEARCH_OPEN_ARIA}
            aria-expanded={search.open && (search.side !== 'page' || search.view === 'results')}
            onClick={search.openSearch}
            data-testid="search-open-topbar"
          >
            <SearchIcon size={20} />
          </button>
        ) : null}
        <button
          type="button"
          className="focus-enter-button"
          aria-label={FOCUS_MODE_ENTER_BUTTON}
          onPointerDown={handleFocusSwitchPointerDown}
        onClick={enterFocusMode}
          data-testid="enter-focus-mode"
        >
          <FocusIcon size={18} />
          <span className="focus-enter-label">{FOCUS_MODE_ENTER_BUTTON}</span>
        </button>
        <button
          type="button"
          className="view-cards-button"
          aria-label={VIEW_CARDS_BUTTON}
          onPointerDown={handleButtonPointerDown}
          onClick={toggleCards}
          data-testid="toggle-cards-topbar"
        >
          <CardsIcon size={20} />
          <span className="view-cards-label">{VIEW_CARDS_BUTTON}</span>
        </button>
        {!focusMode ? (
          <button
            type="button"
            className="quick-idea-button"
            aria-label={QUICK_IDEA_OPEN_LABEL}
            aria-haspopup="dialog"
            aria-expanded={quickIdeaOpen}
            // 不搶走正文焦點，也不打斷正在組的字
            onPointerDown={(event) => keepBodyFocusOnPointerDown(ref.current, event)}
            onClick={openQuickIdea}
            data-testid="quick-idea-open-topbar"
          >
            <LightbulbIcon size={20} />
          </button>
        ) : null}
        {!focusMode ? (
          <FormatMoreButton
            tools={formatTools}
            className="format-more-button"
            testId="format-more-topbar"
            onBeforeOpen={beginQuickIdeaMenuSession}
            onPointerDown={captureMenuSelection}
          />
        ) : null}
        {headerKind === 'stale' && staleDays != null ? (
          <StaleSaveReminder days={staleDays} onSave={saveFromReminder} />
        ) : (
          <SaveHeaderStatus
            kind={headerKind}
            canPickFiles={canPickLocalFiles()}
            lastFileSaveMs={lastFileSaveMs}
            autoSaveActive={autoSaveStatus === 'active'}
            lastSaveWasAuto={lastSaveWasAutoOf ? lastSaveWasAutoOf(projectId) : false}
            onResumeAutoSave={() => void actions.resumeAutoSave?.()}
            onSave={saveFromReminder}
            onSaveAs={() => void actions.saveProjectAs()}
          />
        )}
        {/* WO-152：恢復自動存檔、過期提醒時，緊鄰多一行檔案時間（提醒與入口照舊）。 */}
        {(headerKind === 'stale' || headerKind === 'needs-permission') && lastFileSaveMs != null ? (
          <SaveHeaderStatus
            kind="time"
            canPickFiles={canPickLocalFiles()}
            lastFileSaveMs={lastFileSaveMs}
            autoSaveActive={false}
            lastSaveWasAuto={false}
            onResumeAutoSave={() => undefined}
            onSave={saveFromReminder}
          />
        ) : null}
      </header>
      {dictVisible && dictWhere === 'floating' ? (
        <DictButton
          word={dict.word}
          placement="floating"
          onPointerDown={dict.onPointerDown}
          onPress={dict.onPress}
          onBlur={dict.onButtonBlur}
          onOffline={dictNotice.show}
          testId="dict-button"
        />
      ) : null}
      <DictOfflineNotice visible={dictNotice.visible} placement={dictWhere} />
      <button
        type="button"
        className="floating-tree-trigger"
        aria-label={FLOATING_CHAPTER_TREE_ARIA}
        onClick={() => togglePanel('left')}
        data-testid="toggle-tree-floating"
      >
        <ListTreeIcon size={20} />
        <span className="floating-button-label">{FLOATING_CHAPTER_TREE_ARIA}</span>
      </button>
      {search ? (
        <button
          type="button"
          className="landscape-search-trigger"
          aria-label={BOOK_SEARCH_OPEN_ARIA}
          onClick={search.openSearch}
          data-testid="search-open-landscape"
        >
          <SearchIcon size={20} />
          <span>{BOOK_SEARCH_OPEN_ARIA}</span>
        </button>
      ) : null}
      <button
        type="button"
        className="landscape-cards-trigger"
        aria-label={FLOATING_VIEW_CARDS_ARIA}
        onPointerDown={handleButtonPointerDown}
        onClick={toggleCards}
        data-testid="toggle-cards-landscape"
      >
        <CardsIcon size={18} />
        <span>{VIEW_CARDS_BUTTON}</span>
      </button>
      <button
        type="button"
        className="landscape-focus-trigger"
        aria-label={FOCUS_MODE_LANDSCAPE_ENTER_ARIA}
        onPointerDown={handleFocusSwitchPointerDown}
        onClick={enterFocusMode}
        data-testid="toggle-focus-landscape"
      >
        <FocusIcon size={18} />
        <span className="floating-button-label">{FOCUS_MODE_LANDSCAPE_ENTER_ARIA}</span>
      </button>
      {!focusMode ? (
        <FormatMoreButton
          tools={formatTools}
          className="format-more-floating"
          testId="format-more-landscape"
          onBeforeOpen={beginQuickIdeaMenuSession}
          onPointerDown={captureMenuSelection}
        />
      ) : null}
      <FormatLayer tools={formatTools} extraMenuItems={extraMenuItems} />
      {!focusMode ? <FormatNotice tools={formatTools} /> : null}
      {!focusMode ? (
        <VersionRestoreNotice
          snapshot={state.versionRestoreUndo}
          projectId={projectId}
          chapterId={chapter.id}
          onUndo={handleVersionRestoreUndo}
          onDismiss={() => actions.clearVersionRestoreUndo()}
        />
      ) : null}
      {!focusMode && (trashNotice || showSelectionNotice || quickIdeaNotice) ? (
        <div className="trash-corner-stack">
          {quickIdeaNotice ? (
            <QuickIdeaNotice onView={handleQuickIdeaView} onDismiss={() => setQuickIdeaNotice(null)} />
          ) : null}
          {trashNotice ? (
            <TrashCornerNotice
              message={trashNotice.message}
              onOpen={() => {
                setTrashNotice(null);
                setTrashOpen(true);
              }}
              onDismiss={() => setTrashNotice(null)}
            />
          ) : null}
          {showSelectionNotice ? (
            <TrashSelectionNotice wordCount={selectionWordCount} />
          ) : null}
        </div>
      ) : null}
      <QuickIdeaSheet
        open={quickIdeaOpen && !focusMode}
        bookTitle={project?.title ?? ''}
        layoutMode={layoutMode}
        onClose={() => setQuickIdeaOpen(false)}
        onSave={handleQuickIdeaSave}
      />
      <TrashSheet
        open={trashOpen && !focusMode}
        items={trashItems}
        trashRead={trashRead}
        nodes={project?.nodes ?? []}
        layoutMode={layoutMode}
        isComposing={() => isComposingRef.current}
        onClose={() => setTrashOpen(false)}
        onUpdateReason={(itemId, reason) => actions.updateTrashReason(projectId, itemId, reason)}
        onPutBack={handlePutBackFromTrash}
        onDiscard={(item) => actions.removeTrashItem(projectId, item.itemId, { immediate: true })}
        onUndoDiscard={(item) => actions.restoreDeletedTrashItem(projectId, item, { immediate: true })}
      />
      <ManuscriptVersionSheet
        open={versionsOpen && !focusMode}
        projectId={projectId}
        chapterId={chapter.id}
        chapterTitle={chapter.title}
        versions={currentChapterVersions}
        bookVersions={getProjectChapterVersions(state, projectId)}
        onUndoBookEviction={handleUndoBookEviction}
        versionRead={versionRead}
        layoutMode={layoutMode}
        isComposing={() => isComposingRef.current}
        getCurrentContent={() => ref.current?.value ?? chapter.content ?? ''}
        onClose={() => setVersionsOpen(false)}
        onSaveVersion={handleSaveChapterVersion}
        onUpdateNote={handleUpdateChapterVersionNote}
        onDiscard={handleDiscardChapterVersion}
        onUndoDiscard={handleUndoDiscardChapterVersion}
        onRestoreVersion={handleRestoreChapterVersion}
      />
      <textarea
        ref={ref}
        className={[
          'editor-input',
          searchHooks.marking ? 'is-search-marking' : '',
          cardEdit.editing ? 'is-card-editing' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        data-testid="writing-input"
        defaultValue={openingText}
        name="jiufang-manuscript"
        inputMode="text"
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="off"
        autoComplete="off"
        placeholder={EDITOR_PLACEHOLDER}
        aria-label="正文"
        enterKeyHint="enter"
        readOnly={cardEdit.editing}
        onPointerDown={() => {
          // 編輯卡片時點正文：先存卡片、結束編輯，再落在剛點的位置
          if (cardEdit.editing) {
            caretSnapshotRef.current = null;
            flushCardEdit('body');
          }
        }}
        onFocus={() => {
          setFocused(true);
          saveWritePlaceNow(true);
        }}
        onTouchStart={() => quickIdeaGuardRef.current.userInput()}
        onWheel={() => quickIdeaGuardRef.current.userInput()}
        onKeyDown={() => quickIdeaGuardRef.current.userInput()}
        onScroll={() => {
          // WO-144：記靈感的選單／記入畫面期間，鍵盤收起等造成的捲動不寫閱讀位置
          persistScrollPlace(quickIdeaGuardRef.current, () => saveWritePlaceNow());
        }}
        onCompositionStart={() => {
          isComposingRef.current = true;
          compositionQueue.startComposition();
        }}
        onCompositionEnd={() => {
          isComposingRef.current = false;
          compositionQueue.endComposition();
          if (pendingOpenAfterCompositionRef.current) {
            clearPendingComposition();
            const snapshot =
              capturedSnapshotRef.current ?? captureCaretSnapshot(ref.current, true);
            capturedSnapshotRef.current = null;
            caretSnapshotRef.current = snapshot;
            setIsCardsOpen(true);
          }
        }}
        onBlur={() => {
          setFocused(false);
          if (shouldCancelPendingOpen('blur')) {
            clearPendingComposition();
          }
          const el = ref.current;
          // WO-144：記靈感畫面開著時，焦點移到記入欄造成的失焦不寫游標與閱讀位置
          persistPlaceOnBodyBlur(quickIdeaGuardRef.current, {
            remember: () => {
              if (el) actions.rememberPlace(projectId, chapter.id, el.selectionStart ?? 0);
            },
            // 失焦當下不改記住的鍵盤狀態（切頁也會失焦）；真正離開時以按下當下為準
            save: () => saveWritePlaceNow(typingAtPointerRef.current),
          });
        }}
      />
      <HalfWidthBubble controller={halfWidth} />
      <div
        className={showSymbolBar ? 'editor-assist-row has-symbols' : 'editor-assist-row'}
        data-testid="editor-assist-row"
      >
        <TermAutocompleteBar
          textareaRef={ref}
          projectId={projectId}
          isComposingRef={isComposingRef}
          disabled={cardEdit.editing || searchHooks.marking}
          onFallbackInputRef={autocompleteFallbackRef}
          onOpenCard={handleOpenAutocompleteCard}
        />
        {showSymbolBar ? (
          <SymbolBar
            textareaRef={ref}
            onInsert={handleInsertSymbol}
            onCollapse={() => setSymbolBarEnabled(false)}
            onViewCards={toggleCards}
            onViewCardsPointerDown={handleButtonPointerDown}
            showTitles={pointer === 'mouse'}
          />
        ) : null}
      </div>
      <footer className="editor-status" data-testid="status-bar">
        <DailyProgressBar words={todayWords} goal={goal} met={isGlowing} compact={keyboardOpen} />
        <div className="status-row">
          <span className="status-cluster">
            <span data-testid="chapter-word-count">
              本章字數：
              {chapterWordCount}
            </span>
            {chapter.progress && <StatusBadge code={chapter.progress} />}
          </span>
          {showFooterSaveStatus
            ? (saveStatus.openFiles ? (
                <button
                  type="button"
                  className="save-status"
                  data-testid="save-status"
                  onClick={() => navigate(`/p/${projectId}/files`)}
                >
                  {saveStatus.label}
                </button>
              ) : (
                <span className="save-status" data-testid="save-status">
                  {saveStatus.label}
                </span>
              ))
            : null}
        </div>
        <div className="chapter-jump" data-testid="chapter-jump">
          <button type="button" data-testid="chapter-prev" disabled={!prevId} onClick={() => go(prevId)}>
            {TREE_PREV_CHAPTER}
          </button>
          <button type="button" data-testid="chapter-next" disabled={!nextId} onClick={() => go(nextId)}>
            {TREE_NEXT_CHAPTER}
          </button>
        </div>
        {showHalfWidthStrip && (
          <HalfWidthStrip controller={halfWidth} preferShort={bodyFontScale >= 175} />
        )}
        {search?.thumb ? <SearchThumbNav search={search} /> : null}
        <div
          className={showChapterArrows ? 'thumb-bar has-chapter-nav' : 'thumb-bar'}
          data-testid="thumb-bar"
          hidden={Boolean(search?.thumb)}
        >
          {showChapterArrows ? (
            <button
              type="button"
              className="thumb-button thumb-prev-button"
              aria-label={TREE_PREV_CHAPTER}
              disabled={!prevId}
              onClick={() => go(prevId)}
              data-testid="thumb-prev-button"
            >
              <span className="thumb-arrow" aria-hidden="true">‹</span>
              <span>{TREE_PREV_CHAPTER}</span>
            </button>
          ) : null}
          <button
            type="button"
            className="thumb-button thumb-tree-button"
            aria-label={
              layoutMode === 'phone-portrait' ? BACK_TO_CHAPTER_TREE_ARIA : OPEN_CHAPTER_TREE_ARIA
            }
            onClick={() =>
              layoutMode === 'phone-portrait'
                ? navigate(`/p/${projectId}/write`)
                : togglePanel('left')
            }
            data-testid="thumb-tree-button"
          >
            <ListTreeIcon size={18} />
            <span>{TREE_DRAWER_BUTTON}</span>
          </button>
          <button
            type="button"
            className="thumb-button thumb-cards-button"
            aria-label={VIEW_CARDS_BUTTON}
            onPointerDown={handleButtonPointerDown}
            onClick={toggleCards}
            data-testid="thumb-cards-button"
          >
            <CardsIcon size={18} />
            <span>{VIEW_CARDS_BUTTON}</span>
          </button>
          <button
            type="button"
            className="thumb-button thumb-focus-button"
            aria-label={FOCUS_MODE_THUMB_ENTER_LABEL}
            onPointerDown={handleFocusSwitchPointerDown}
        onClick={enterFocusMode}
            data-testid="thumb-focus-button"
          >
            <FocusIcon size={18} />
            <span>{FOCUS_MODE_THUMB_ENTER_LABEL}</span>
          </button>
          {showChapterArrows ? (
            <button
              type="button"
              className="thumb-button thumb-next-button"
              aria-label={TREE_NEXT_CHAPTER}
              disabled={!nextId}
              onClick={() => go(nextId)}
              data-testid="thumb-next-button"
            >
              <span className="thumb-arrow" aria-hidden="true">›</span>
              <span>{TREE_NEXT_CHAPTER}</span>
            </button>
          ) : null}
        </div>
      </footer>
      {/* WO-117：恆產生；一般模式 display:none（移出無障礙樹），專注與橫拿打字才顯示，由 CSS 決定 */}
      <div className="focus-bottom-status" data-testid="focus-bottom-status">
        <span>{todayWordsLabel(todayWords, goal)}</span>
        <span className="focus-status-sep">·</span>
        <span>{focusBottomSaveText}</span>
      </div>
      {isCardsOpen && !focusMode && layoutMode !== 'wide' && (
        <WritingCardsDrawer
          key={projectId}
          projectId={projectId}
          jumpTarget={cardJumpTarget ?? localCardJump}
          resumeEditing={!panelOpenAtEntry.current}
          onClose={closeCards}
          onSaved={(message) => {
            // 手機直拿完成後面板會收起，提示改由全頁提示顯示
            if (layoutMode === 'phone-portrait') actions.toast(message);
          }}
          onOpenInDataset={() => {
            flushCardEdit('close');
            navigate(`/p/${projectId}/cards`);
          }}
        />
      )}
    </div>
  );
}
