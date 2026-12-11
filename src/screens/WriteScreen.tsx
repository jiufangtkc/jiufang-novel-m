[... earlier output omitted: 490 lines, 19524 characters dropped from the start ...]
    let prevId: string | null = null;
    if (location) {
      const list = location.parentId
        ? (findNode(book.nodes, location.parentId)?.children ?? [])
        : book.nodes;
      prevId = list[location.index - 1]?.id ?? null;
    }
    const place: TreePlace = { nodeId: id, prevId, offset };
    saveTreePlace(window.sessionStorage, book.id, place);
    setHighlightId(id);
    if (layoutMode === 'medium' || layoutMode === 'phone-landscape') {
      closePanel('left');
    }
  }

  /** WO-148：大綱點標題 → 與目錄點章同一條路徑（記住位置、收起浮出的目錄，再進正文）。 */
  function openFromOutline(id: string) {
    remember(id);
    navigate(`/p/${book.id}/write/${id}`);
  }

  function commit(
    next: ChapterNode[] | null,
    bar: string | null,
    extra?: Pick<UndoBar, 'structure' | 'deletedMany' | 'floating'> & { deleted?: DeletedRecord | null },
  ) {
    if (!next) return;
    if (bar) {
      setUndo({
        text: bar,
        token: Date.now(),
        deleted: extra?.deleted ?? undefined,
        structure: extra?.structure,
        deletedMany: extra?.deletedMany,
        floating: extra?.floating,
      });
    } else setUndo(null);
    actions.setNodes(book.id, next);
  }

  async function undoNow() {
    if (!undo) return;
    // WO-162：整批復原前，先把正文框的字照平常打字送出（字數才會入帳），再改目錄。
    if (undo.deletedMany || undo.structure?.kind === 'move-many') flushLiveDraftNow();
    const current = liveNodes();
    if (undo.deletedMany) {
      const records = undo.deletedMany;
      setUndo(null);
      pendingScroll.current = records[0]!.node.id;
      await actions.restoreDeletedChapters(book.id, records, current);
      return;
    }
    if (undo.deleted) {
      const deleted = undo.deleted;
      if (restoringDeletedIdsRef.current.has(deleted.id)) return;
      restoringDeletedIdsRef.current.add(deleted.id);
      setUndo(null);
      pendingScroll.current = deleted.node.id;
      try {
        const next = findNode(current, deleted.node.id)
          ? current
          : expandToNode(nodesAfterDeleteUndo(current, { snapshot: [], deleted }), deleted.node.id);
        await actions.restoreDeletedChapter(book.id, deleted, next);
      } finally {
        restoringDeletedIdsRef.current.delete(deleted.id);
      }
      return;
    } else if (undo.structure) {
      actions.setNodes(book.id, nodesAfterStructureUndo(current, undo.structure));
      if (undo.structure.kind === 'move' || undo.structure.kind === 'rename' || undo.structure.kind === 'progress') {
        pendingScroll.current = undo.structure.id;
      }
    }
    setUndo(null);
  }
  undoAction.current = undo ? () => { void undoNow(); } : null;

  function liveNodes(): ChapterNode[] {
    const live = readLiveDraftFromEditor();
    if (!live || live.projectId !== book.id || !findNode(book.nodes, live.chapterId)) return book.nodes;
    return updateNode(book.nodes, live.chapterId, (item) => ({ ...item, content: live.text }));
  }

  function removeNode(id: string) {
    const node = findNode(book.nodes, id);
    const next = withoutNode(book.nodes, id);
    if (!node || !next) return;
    const viewingChapterId =
      chapterId && findNode(book.nodes, chapterId) ? chapterId : null;
    const loseCurrentChapter =
      viewingChapterId != null &&
      (viewingChapterId === id || !findNode(next, viewingChapterId));
    const neighborId = loseCurrentChapter
      ? neighborChapterId(book.nodes, viewingChapterId, 1) ??
        neighborChapterId(book.nodes, viewingChapterId, -1)
      : null;
    const stamped = liveNodes();
    const when = Date.now();
    const record = deletedFromNode(
      stamped,
      id,
      when,
      `del-${when}-${id}`,
      getProjectCards(state, book.id),
    );
    if (record) void updateArchive((current) => archiveDeletion(current, record, versionsForNode(record.node, when)), 'delete');
    commit(next, treeDeletedToast(node.title), { deleted: record });
    if (pickedId === id) setPickedId(null);
    setConfirmId(null);
    setMenu(null);
    if (loseCurrentChapter) {
      if (neighborId && findNode(next, neighborId)) {
        navigate(`/p/${book.id}/write/${neighborId}`);
      } else {
        navigate(`/p/${book.id}/write`);
      }
    }
  }

  function moveChecked(destination: MoveDestination) {
    const next = moveNodesTo(book.nodes, multi.ids, destination);
    multi.openSheet(null);
    // 沒有任何位置變動時回傳的就是原本那些節點，不顯示「已移動」。
    if (!next || next.every((node, index) => node === book.nodes[index])) return;
    commit(next, multiMovedToast(multi.ids.length, multi.level), {
      structure: { kind: 'move-many', items: placesOf(book.nodes, multi.ids) },
      floating: true,
    });
    multi.clear();
  }

  function removeChecked() {
    // 剛打的字先入帳；之後的目錄要用併入正文框的那一份，不能拿舊的蓋回去。
    flushLiveDraftNow();
    const current = liveNodes();
    const next = withoutNodes(current, multi.ids);
    if (!next) return;
    const when = Date.now();
    const records = deletedRecordsFor(current, multi.ids, when, getProjectCards(state, book.id));
    const redirect = chapterId ? redirectAfterDelete(current, next, chapterId) : null;
    void updateArchive(
      (current) =>
        records.reduceRight((acc, record) => archiveDeletion(acc, record, versionsForNode(record.node, when)), current),
      'delete',
    );
    commit(next, multiDeletedToast(records.length, multi.level), { deletedMany: records, floating: true });
    multi.clear();
    if (!redirect) return;
    keepTreeOpenRef.current = true;
    navigate(redirect.chapterId ? `/p/${book.id}/write/${redirect.chapterId}` : `/p/${book.id}/write`);
  }

  function changeMultiLevel(level: ScreenMultiLevel) {
    multi.setLevel(level);
    // 切到幕：有幕的章（和它的卷）展開。展開收合不算改稿。
    if (level === 'scene') for (const id of collapsedAbove(book.nodes, level)) actions.toggleNode(book.id, id);
  }

  function finishRename(id: string, title: string, intent: RenameIntent) {
    const next = renameNode(book.nodes, id, title);
    if (!next) {
      setNameError(true);
      return;
    }
    commit(next, null);
    setRenameId(null);
    setInlineId(null);
    setNameError(false);
    setRenameIntent('stay');
    if (id === freshChapterId) setFreshChapterId(null);
    if (intent === 'write') navigate(`/p/${book.id}/write/${id}`, { state: { focusWriting: true } });
  }

  function cancelFresh(id: string | null) {
    if (id && id === freshChapterId) {
      const node = findNode(book.nodes, id);
      const next = discardFreshChapter(book.nodes, {
        id,
        freshId: freshChapterId,
        content: node?.content ?? '',
        childCount: node?.children?.length ?? 0,
      });
      if (next) {
        actions.setNodes(book.id, next);
        setUndo(null);
      }
    }
    setFreshChapterId(null);
    setRenameId(null);
    setInlineId(null);
    setNameError(false);
    setRenameIntent('stay');
  }

  function whenLabel(savedAt: number): string {
    const date = new Date(savedAt);
    return `${formatCalendarDateFromDate(date)} ${formatClockTime(date)}`;
  }

  async function recover(record: DeletedRecord, atEnd: boolean) {
    if (restoringDeletedIdsRef.current.has(record.id)) return;
    restoringDeletedIdsRef.current.add(record.id);
    try {
      const current = liveNodes();
      const placed = findNode(current, record.node.id)
        ? current
        : expandToNode(placeRecovered(current, record, atEnd), record.node.id);
      const { persisted } = await actions.restoreDeletedChapter(book.id, record, placed);
      if (persisted) {
        setDeletedOpen(false);
      }
      setUndo(null);
      pendingScroll.current = record.node.id;
    } finally {
      restoringDeletedIdsRef.current.delete(record.id);
    }
  }

  async function restoreVersion(version: ChapterVersion) {
    const node = findNode(book.nodes, version.nodeId);
    if (!node || node.type === 'folder') return;
    const live = readLiveDraftFromEditor();
    const content = live && live.projectId === book.id && live.chapterId === node.id ? live.text : (node.content ?? '');
    const savedAt = Date.now();
    let kept = true;
    try {
      await updateArchive(
        (current) =>
          withVersion(
            current,
            versionFromNode({ id: node.id, title: node.title, content }, savedAt, `v-${savedAt}-${node.id}`),
          ),
        'restore',
      );
    } catch {
      kept = false;
    }
    const nextContent = contentAfterVersionRestore(kept, content, version.content);
    if (nextContent === content && !kept) return;
    actions.setNodes(
      book.id,
      updateNode(book.nodes, node.id, (item) => nodeAfterVersionRestore(item, { content: nextContent })),
    );
    if (chapterId === node.id) setEditorEpoch((value) => value + 1);
    setPreview(null);
    setVersionFor(null);
  }

  function shift(id: string, delta: -1 | 1) {
    const location = locateNode(book.nodes, id);
    const next = moveBy(book.nodes, id, delta);
    const title = findNode(book.nodes, id)?.title ?? '';
    if (next && location) {
      commit(next, treeMovedToast(title), {
        structure: { kind: 'move', id, parentId: location.parentId, index: location.index },
      });
      pendingScroll.current = id;
    }
  }

  function requestDelete(id: string) {
    const node = findNode(book.nodes, id);
    if (!node) return;
    if (removalImpact(node).needsConfirm) {
      setConfirmId(id);
      setMenu(null);
      return;
    }
    removeNode(id);
  }

  function addChapter(anchorId: string | null) {
    const id = `ch-${Date.now()}`;
    const title = titleForNewChapter(book.nodes, anchorId);
    const node: ChapterNode = {
      id,
      type: 'file',
      title,
      progress: 'Draft',
      content: '',
      expanded: true,
    };
    const next = insertBelowAnchor(book.nodes, anchorId, node);
    commit(next, treeAddedToast(title), { structure: { kind: 'add', id } });
    pendingScroll.current = id;
    setPickedId(id);
    setFreshChapterId(id);
    setRenameIntent('write');
    if (desktop) setInlineId(id);
    else setRenameId(id);
    setMenu(null);
  }

  function addVolume(anchorId: string | null) {
    const id = `vol-${Date.now()}`;
    const node: ChapterNode = { id, type: 'folder', title: TREE_NEW_VOLUME, expanded: true, children: [] };
    const anchor = anchorId ? locateNode(book.nodes, anchorId) : null;
    let rootIndex = book.nodes.length;
    if (anchor) {
      let cursor = anchorId;
      let location = locateNode(book.nodes, cursor ?? '');
      while (location?.parentId) {
        cursor = location.parentId;
        location = locateNode(book.nodes, cursor);
      }
      if (location) rootIndex = location.index + 1;
    }
    const next = book.nodes.slice();
    next.splice(rootIndex, 0, node);
    commit(next, treeAddedToast(TREE_NEW_VOLUME), { structure: { kind: 'add', id } });
    pendingScroll.current = id;
    // WO-124：新卷改名後留在目錄，不要沿用新章的 write 意圖而跳進正文。
    setRenameIntent('stay');
    setRenameId(id);
    setMenu(null);
  }

  // WO-124：卷內「＋ 在這卷新增章」。目標卷不在了就停手，免得掉到根層備援。
  function addChapterInVolume(volumeId: string) {
    if (!volumeStillExists(book.nodes, volumeId)) return;
    addChapter(volumeId);
  }

  function addScene(chapterNodeId: string) {
    const chapterNode = findNode(book.nodes, chapterNodeId);
    if (!chapterNode || chapterNode.type !== 'file') return;
    const scene = createScene(chapterNode, `sc-${Date.now()}`);
    const parent = locateNode(book.nodes, chapterNodeId);
    if (!parent) return;
    const walk = (list: readonly ChapterNode[]): ChapterNode[] =>
      list.map((node) => {
        if (node.id !== chapterNodeId) {
          return node.children ? { ...node, children: walk(node.children) } : node;
        }
        return { ...node, expanded: true, children: [...(node.children ?? []), scene] };
      });
    commit(walk(book.nodes), treeAddedToast(scene.title), { structure: { kind: 'add', id: scene.id } });
    setMenu(null);
  }

  const deleteLabel = (node: ChapterNode) =>
    node.type === 'folder' ? TREE_DELETE_VOLUME : node.type === 'scene' ? TREE_DELETE_SCENE : TREE_DELETE_CHAPTER;

  const impact = confirmNode ? removalImpact(confirmNode) : null;

  const isYieldLeft =
    (layoutMode === 'phone-landscape' || layoutMode === 'medium') && sidePanels.left;
  const isYieldRight =
    (layoutMode === 'phone-landscape' || layoutMode === 'medium') && sidePanels.right;
  const yieldClasses = [
    isYieldLeft ? 'yield-left' : '',
    isYieldRight ? 'yield-right' : '',
    isYieldLeft || isYieldRight ? 'is-yielding' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={[
        chapterId ? 'write-layout has-chapter' : 'write-layout',
        yieldClasses,
        sidePanels.left ? 'tree-open' : 'tree-closed',
        sidePanels.right ? 'aside-open' : 'aside-closed',
        focusMode ? 'is-focus-mode' : '',
        search.open ? (search.inTree ? 'is-tree-searching search-left' : `is-searching search-${search.side}`) : '',
      ]
        .filter(Boolean)
        .join(' ')}
      data-testid="write-screen"
      data-yield={isYieldLeft ? 'left' : isYieldRight ? 'right' : 'none'}
      data-yielding={isYieldLeft ? 'left' : isYieldRight ? 'right' : undefined}
    >
      <section
        className={[
          showOrganize ? 'tree-pane is-organizing' : 'tree-pane',
          sidePanels.left ? 'is-open' : 'is-closed',
        ]
          .filter(Boolean)
          .join(' ')}
        data-testid="chapter-tree"
      >
        <header className="topbar">
          {showOrganize ? (
            <h1>{TREE_ORGANIZE}</h1>
          ) : rename.inline ? (
            <InlineBookTitle title={book.title} onCommit={rename.finish} />
          ) : (
            <BookTitleButton title={book.title} onClick={() => rename.open(desktop ? 'inline' : 'sheet')} />
          )}
          {showOrganize ? (
            <button
              type="button"
              className="button primary"
              data-testid="organize-done"
              onClick={() => {
                setOrganizing(false);
                multi.exit();
                if (organizeFromOutline) {
                  setOrganizeFromOutline(false);
                  chooseLeftTab('outline');
                }
              }}
            >
              {TREE_DONE}
            </button>
          ) : (
            <button
              type="button"
              className="icon-button tree-close-button"
              aria-label={CLOSE_CHAPTER_TREE_ARIA}
              onClick={() => {
                setMenu(null);
                closePanel('left');
              }}
              data-testid="close-tree-pane"
            >
              <CloseIcon size={20} />
            </button>
          )}
        </header>
        {showOrganize ? null : (
          <div className="tree-search-tabs" role="tablist" aria-label={BOOK_SEARCH_TITLE} data-testid="tree-search-tabs">
            <button
              type="button"
              role="tab"
              className="tree-search-tab"
              aria-selected={shownTab === 'tree'}
              data-testid="tree-tab-tree"
              onClick={() => {
                if (searchInLeft) search.closeSearch();
                chooseLeftTab('tree');
              }}
            >
              <ListTreeIcon size={16} />
              {BOOK_SEARCH_TAB_TREE}
            </button>
            <button
              type="button"
              role="tab"
              className="tree-search-tab"
              aria-selected={shownTab === 'outline'}
              data-testid="tree-tab-outline"
              onClick={() => {
                // 先把正文還沒送出的字交出去，大綱的字數與開頭預覽才是最新的。
                flushLiveDraftNow();
                if (searchInLeft) search.closeSearch();
                chooseLeftTab('outline');
              }}
            >
              <BookOutlineIcon size={16} />
              {OUTLINE_TAB}
            </button>
            <button
              type="button"
              role="tab"
              className="tree-search-tab"
              aria-selected={shownTab === 'search'}
              data-testid="tree-tab-search"
              onClick={() => {
                // 四種版面都在目錄區塊內顯示同一個全書搜尋（窄版原本的搜尋入口照舊）。
                chooseLeftTab('search');
                search.openSearchInTree();
              }}
            >
              <SearchIcon size={16} />
              {BOOK_SEARCH_TAB_SEARCH}
            </button>
          </div>
        )}
        {searchInLeft ? <BookSearchPanel search={search} variant="left" compact={layoutMode === 'phone-landscape'} /> : null}
        {showOutline ? (
          <div className="scroll-pane outline-scroll" data-testid="outline-scroll">
            <OutlinePane
              nodes={book.nodes}
              onOpenNode={openFromOutline}
              onToggleVolume={(id) => actions.toggleNode(book.id, id)}
              onSaveSummary={(id, text) => actions.setSceneSummary(book.id, id, text)}
            />
          </div>
        ) : null}
        <div className="scroll-pane" ref={scrollRef} hidden={searchInLeft || showOutline}>
          <ChapterTree
            projectId={book.id}
            nodes={book.nodes}
            depth={0}
            selectedId={(showOrganize ? pickedId : chapterId ?? highlightId) ?? undefined}
            organizing={showOrganize}
            desktop={desktop}
            draggingId={draggingId}
            drop={drop}
            editingId={inlineId}
            onToggle={(id) => actions.toggleNode(book.id, id)}
            onMore={(id) => setMenu({ id, kind: desktop ? 'full' : 'short' })}
            onOpenChapter={remember}
            onPick={setPickedId}
            onProgress={(id) => setMenu({ id, kind: 'progress' })}
            onDragStart={(id) => {
              if (!desktop && !showOrganize) return;
              setDraggingId(id);
              setPickedId(id);
            }}
            onRename={(id, title) => finishRename(id, title, renameIntent)}
            onCancelRename={() => cancelFresh(inlineId)}
            onDismissInline={() => {
              setInlineId(null);
              setNameError(false);
            }}
            onInlineRename={(id) => {
              setPickedId(id);
              setInlineId(id);
            }}
            multi={showOrganize && multi.active ? multi.treeProps : undefined}
            inlineAdd={{
              onAddVolume: () => addVolume(null),
              onAddChapter: addChapterInVolume,
              onAddScene: addScene,
            }}
          />
          {archive.deleted.length > 0 ? (
            <button type="button" className="recover-deleted" data-testid="find-deleted" onClick={() => setDeletedOpen(true)}>
              {TREE_FIND_DELETED}
            </button>
          ) : null}
        </div>
        {undo && !searchInLeft ? (
          <div className={undo.floating ? 'undo-slot is-floating' : 'undo-slot'} key={undo.token}>
            <div className="undo-bar" data-testid="tree-undo">
              <span>{undo.text}</span>
              <button
                type="button"
                data-testid="tree-undo-btn"
                onClick={undoNow}
              >
                {TREE_UNDO}
              </button>
              <span className="undo-meter" />
            </div>
          </div>
        ) : null}
        {searchInLeft ? null : showOrganize && multi.active ? (
          <TreeMultiDock
            level={multi.level}
            count={multi.ids.length}
            hasScenes={multi.hasScenes}
            onLevel={changeMultiLevel}
            onMove={() => multi.openSheet('move')}
            onDelete={() => multi.openSheet('delete')}
            onEnd={multi.exit}
          />
        ) : showOrganize ? (
          <div className="organize-dock">
            <p className="hint">{picked ? treeSelectedHint(picked.title) : TREE_DRAG_HINT}</p>
            <div className="organize-actions">
              <button type="button" disabled={!picked || !canMoveBy(book.nodes, picked.id, -1)} onClick={() => picked && shift(picked.id, -1)}>
                {TREE_MOVE_UP}
              </button>
              <button type="button" disabled={!picked || !canMoveBy(book.nodes, picked.id, 1)} onClick={() => picked && shift(picked.id, 1)}>
                {TREE_MOVE_DOWN}
              </button>
              <button type="button" disabled={!picked} onClick={() => {
                if (!picked) return;
                setRenameIntent('stay');
                setRenameId(picked.id);
              }}>
                {TREE_RENAME}
              </button>
              <button type="button" disabled={!picked} onClick={() => picked && setMenu({ id: picked.id, kind: 'more' })}>
                {TREE_MORE}
              </button>
              <button
                type="button"
                className="organize-multi"
                data-testid="organize-multi"
                onClick={() => {
                  setPickedId(null);
                  multi.enter();
                }}
              >
                {MULTI_ENTER}
              </button>
            </div>
          </div>
        ) : showOutline ? (
          <div className="tree-tools outline-tools" data-testid="outline-tools">
            <button
              type="button"
              className="button secondary"
              data-testid="outline-organize"
              onClick={() => {
                // 切回「目錄」並進入既有的整理模式；整理完回到大綱。
                setOrganizeFromOutline(true);
                chooseLeftTab('tree', false);
                setOrganizing(true);
              }}
            >
              {OUTLINE_ORGANIZE}
            </button>
          </div>
        ) : (
          <div className="tree-tools" data-testid="tree-tools">
            <button type="button" className="button secondary" data-testid="organize-toggle" onClick={() => setOrganizing(true)}>
              {TREE_ORGANIZE}
            </button>
            <button
              type="button"
              className="button primary"
              data-testid="add-chapter"
              onClick={() => addChapter(highlightId ?? loadTreePlace(window.sessionStorage, book.id)?.nodeId ?? null)}
            >
              {TREE_ADD_CHAPTER}
            </button>
          </div>
        )}
        {showKeyboardHints && !showOrganize && !searchInLeft && !showOutline ? (
          <p className="hint tree-desktop-hint">{treeDesktopHint()}</p>
        ) : null}
      </section>
      <section
        className={['editor-pane', yieldClasses].filter(Boolean).join(' ')}
        data-testid="editor-pane"
        data-yield={isYieldLeft ? 'left' : isYieldRight ? 'right' : 'none'}
        data-yielding={isYieldLeft ? 'left' : isYieldRight ? 'right' : undefined}
      >
        {chapter ? (
          <EditorPane
            key={`${chapter.id}:${editorEpoch}`}
            projectId={book.id}
            chapter={chapter}
            search={search}
            cardJumpTarget={cardJumpTarget}
            onJumpToCard={handleJumpToCard}
            onClearCardJump={clearCardJump}
          />
        ) : chapterId ? (
          <div className="editor-empty">
            <p>{CHAPTER_NOT_FOUND}</p>
          </div>
        ) : (
          <div className="editor-empty wide-hint">
            <p>點左邊的章或幕開始寫作。</p>
            {!sidePanels.left ? (
              <button
                type="button"
                className="button primary wide-hint-open-tree"
                onClick={() => openPanel('left')}
                data-testid="open-tree-empty"
              >
                {OPEN_CHAPTER_TREE_ARIA}
              </button>
            ) : null}
          </div>
        )}
      </section>
      <aside
        className={[
          sidePanels.right ? 'write-aside is-open' : 'write-aside is-closed',
          cardEditing && layoutMode === 'wide' ? 'is-card-editing' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        data-testid="write-aside"
        aria-label={CARDS_PANEL_ARIA}
      >
        {sidePanels.right && layoutMode === 'wide' && (
          <WritingCardsDrawer
            key={book.id}
            projectId={book.id}
            jumpTarget={cardJumpTarget}
            resumeEditing={!rightPanelOpenAtEntry.current}
            onClose={() => {
              setCardJumpTarget(null);
              closePanel('right');
            }}
            onOpenInDataset={() => navigate(`/p/${book.id}/cards`)}
          />
        )}
      </aside>
      {search.side !== 'left' ? (
        <BookSearchPanel search={search} variant={search.side} compact={layoutMode === 'phone-landscape'} />
      ) : null}

      {menuNode && menu?.kind === 'progress' ? (
        <Sheet title={TREE_PROGRESS} testId="progress-menu" closeOnEscape onClose={() => setMenu(null)}>
          <div className="menu-list">
            {PROGRESS_ORDER.map((code) => (
              <button
                key={code}
                type="button"
                className={menuNode.progress === code ? 'menu-item is-current' : 'menu-item'}
                onClick={() => {
                  actions.setProgress(book.id, menuNode.id, code);
                  setMenu(null);
                }}
              >
                {progressLabel(code)}
                {menuNode.progress === code ? ' ✓' : ''}
              </button>
            ))}
          </div>
        </Sheet>
      ) : null}

      {menuNode && (menu?.kind === 'short' || menu?.kind === 'full' || menu?.kind === 'more') ? (
        <Sheet title={menuNode.title} testId="node-menu" closeOnEscape onClose={() => setMenu(null)}>
          {menu.kind === 'more' ? (
            <p className="hint">
              {treeMoreSummary(
                menuNode.type === 'folder' ? TREE_KIND_VOLUME : menuNode.type === 'scene' ? TREE_KIND_SCENE : TREE_KIND_CHAPTER,
                removalImpact(menuNode).chapters,
                removalImpact(menuNode).scenes,
                formatInteger(removalImpact(menuNode).words),
              )}
            </p>
          ) : null}
          {/* WO-166：整理目錄的「更多」不重複底部列已有的改名、上移、下移 */}
          {menu.kind !== 'more' ? (
            <button type="button" className="menu-item" onClick={() => {
              setMenu(null);
              setRenameIntent('stay');
              if (desktop) setInlineId(menuNode.id);
              else setRenameId(menuNode.id);
            }}>
              {TREE_RENAME}
              {showKeyboardHints ? <small>F2</small> : null}
            </button>
          ) : null}
          {menu.kind !== 'short' ? (
            <button type="button" className="menu-item" onClick={() => addChapter(menuNode.id)}>
              {TREE_ADD_CHAPTER_BELOW}
            </button>
          ) : null}
          {menu.kind !== 'short' ? (
            <button type="button" className="menu-item" onClick={() => addVolume(menuNode.id)}>
              {TREE_ADD_VOLUME}
            </button>
          ) : null}
          {menuNode.type === 'file' ? (
            <button type="button" className="menu-item" onClick={() => addScene(menuNode.id)}>
              {TREE_ADD_SCENE}
            </button>
          ) : null}
          {menu.kind === 'full' ? (
            <>
              <button type="button" className="menu-item" disabled={!canMoveBy(book.nodes, menuNode.id, -1)} onClick={() => { shift(menuNode.id, -1); setMenu(null); }}>
                {TREE_MOVE_UP}
                {showKeyboardHints ? <small>{desktopMoveUpShortcut()}</small> : null}
              </button>
              <button type="button" className="menu-item" disabled={!canMoveBy(book.nodes, menuNode.id, 1)} onClick={() => { shift(menuNode.id, 1); setMenu(null); }}>
                {TREE_MOVE_DOWN}
                {showKeyboardHints ? <small>{desktopMoveDownShortcut()}</small> : null}
              </button>
            </>
          ) : null}
          {menuNode.type === 'file' && (menu.kind !== 'short' || volumes.length > 0) ? (
            <button type="button" className="menu-item" onClick={() => setMenu({ id: menuNode.id, kind: 'volume' })}>
              {TREE_MOVE_VOLUME}
            </button>
          ) : null}
          {menuNode.type !== 'folder' ? (
            <button
              type="button"
              className="menu-item"
              onClick={() => {
                setVersionFor(menuNode.id);
                setMenu(null);
              }}
            >
              {TREE_FIND_VERSION}
            </button>
          ) : null}
          <div className="menu-sep" />
          <button type="button" className="menu-item danger" onClick={() => requestDelete(menuNode.id)}>
            {deleteLabel(menuNode)}
            {showKeyboardHints ? <small>Del</small> : null}
          </button>
        </Sheet>
      ) : null}

      {menu?.kind === 'volume' && menuNode?.type === 'file' ? (
        <Sheet title={TREE_MOVE_VOLUME} testId="volume-menu" closeOnEscape onClose={() => setMenu(null)}>
          <button
            type="button"
            className="menu-item"
            onClick={() => {
              const location = locateNode(book.nodes, menuNode.id);
              const next = moveChapterToVolume(book.nodes, menuNode.id, null);
              commit(
                next,
                treeMovedToast(menuNode.title),
                location
                  ? { structure: { kind: 'move', id: menuNode.id, parentId: location.parentId, index: location.index } }
                  : undefined,
              );
              setMenu(null);
            }}
          >
            {TREE_MOVE_ROOT}
          </button>
          {volumes.map((volume) => (
            <button
              key={volume.id}
              type="button"
              className="menu-item"
              onClick={() => {
                const location = locateNode(book.nodes, menuNode.id);
                const next = moveChapterToVolume(book.nodes, menuNode.id, volume.id);
                commit(
                  next,
                  treeMovedToast(menuNode.title),
                  location
                    ? { structure: { kind: 'move', id: menuNode.id, parentId: location.parentId, index: location.index } }
                    : undefined,
                );
                setMenu(null);
              }}
            >
              {volume.title}
            </button>
          ))}
        </Sheet>
      ) : null}

      {renameNodeNow ? (
        <div className="sheet-backdrop" role="presentation" onClick={() => cancelFresh(renameId)}>
          <form
            className="dialog"
            role="dialog"
            data-testid="rename-dialog"
            onClick={(event) => event.stopPropagation()}
            onSubmit={(event) => {
              event.preventDefault();
              const input = event.currentTarget.elements.namedItem('title');
              const value = input instanceof HTMLInputElement ? input.value : '';
              finishRename(renameNodeNow.id, value, renameIntent);
            }}
          >
            <h2>{renameIntent === 'write' ? TREE_NAME_NEW_CHAPTER : TREE_RENAME}</h2>
            <input
              name="title"
              data-testid="rename-title"
              defaultValue={renameNodeNow.title}
              autoFocus
              onFocus={(event) => focusTitleInput(event.currentTarget)}
            />
            {nameError ? <p className="hint">{TREE_EMPTY_NAME}</p> : null}
            <div className="dialog-actions rename-actions">
              <button type="button" className="button secondary" onClick={() => cancelFresh(renameNodeNow.id)}>
                {TREE_CANCEL}
              </button>
              <button type="submit" className="button primary">
                {renameIntent === 'write' ? TREE_START_WRITING : TREE_SAVE_NAME}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {confirmNode && impact ? (
        <div className="sheet-backdrop" role="presentation" onClick={() => setConfirmId(null)}>
          <div className="dialog" role="dialog" data-testid="delete-confirm" onClick={(event) => event.stopPropagation()}>
            <h2>{treeDeleteQuestion(confirmNode.title)}</h2>
            <p>{treeDeleteImpact(impact.chapters, impact.scenes, formatInteger(impact.words))}</p>
            <p className="hint">{TREE_UNDO_HINT}</p>
            {deleteConfirmShowsRecoverable(archivePersistOk) ? (
              <p className="hint">{deleteRecoverableHint(desktop)}</p>
            ) : null}
            <div className="dialog-actions delete-actions">
              <button
                type="button"
                className="button danger"
                onClick={() => removeNode(confirmNode.id)}
              >
                {TREE_CONFIRM_DELETE}
              </button>
              <button type="button" className="button secondary keep" onClick={() => setConfirmId(null)}>
                {TREE_KEEP}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {multi.active && multi.sheet === 'move' && multi.ids.length > 0 ? (
        <Sheet title={MULTI_MOVE_TITLE} testId="multi-move-menu" closeOnEscape onClose={() => multi.openSheet(null)}>
          <TreeMultiMoveList nodes={book.nodes} level={multi.level} checked={multi.treeProps.checked} onPick={moveChecked} />
        </Sheet>
      ) : null}

      {multi.active && multi.sheet === 'delete' && multi.ids.length > 0 ? (
        <TreeMultiDeleteConfirm
          nodes={liveNodes()}
          level={multi.level}
          ids={multi.ids}
          archivePersistOk={archivePersistOk}
          desktop={desktop}
          onDelete={removeChecked}
          onKeep={() => multi.openSheet(null)}
        />
      ) : null}

      {versionFor ? (
        <Sheet title={TREE_FIND_VERSION} testId="version-sheet" onClose={() => { setVersionFor(null); setPreview(null); }}>
          {(archive.versions[versionFor] ?? []).length === 0 ? (
            <p className="hint">{TREE_VERSION_EMPTY}</p>
          ) : (
            <div className="version-list">
              {(archive.versions[versionFor] ?? []).map((version) => (
                <div key={version.id} className="version-row">
                  <span>{versionRowLabel(whenLabel(version.savedAt), formatInteger(countWords(version.content)))}</span>
                  <button type="button" onClick={() => setPreview(version)}>
                    {TREE_VERSION_PREVIEW}
                  </button>
                </div>
              ))}
            </div>
          )}
        </Sheet>
      ) : null}

      {preview ? (
        <div className="sheet-backdrop" role="presentation" onClick={() => setPreview(null)}>
          <div className="dialog" role="dialog" data-testid="version-preview" onClick={(event) => event.stopPropagation()}>
            <h2>{preview.title}</h2>
            <p className="hint">{TREE_VERSION_READONLY}</p>
            <textarea className="version-preview" readOnly value={preview.content} aria-label={TREE_VERSION_PREVIEW} />
            <div className="dialog-actions">
              <button type="button" className="button secondary" onClick={() => setPreview(null)}>
                {TREE_CANCEL}
              </button>
              <button type="button" className="button primary" onClick={() => restoreVersion(preview)}>
                {TREE_RESTORE_VERSION}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {deletedOpen ? (
        <Sheet title={TREE_FIND_DELETED} testId="deleted-sheet" onClose={() => setDeletedOpen(false)}>
          <div className="version-list">
            {archive.deleted.map((record) => (
              <div key={record.id} className="deleted-row">
                <strong>{record.title}</strong>
                <p className="hint">{versionRowLabel(whenLabel(record.deletedAt), formatInteger(removalImpact(record.node).words))}</p>
                <div className="dialog-actions">
                  <button type="button" className="button secondary" onClick={() => recover(record, false)}>
                    {TREE_PUT_BACK}
                  </button>
                  <button type="button" className="button secondary" onClick={() => recover(record, true)}>
                    {TREE_PUT_END}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </Sheet>
      ) : null}
      {rename.dialogs}
    </div>
  );
}

function Sheet({
  title,
  testId,
  onClose,
  closeOnEscape = false,
  children,
}: {
  title: string;
  testId: string;
  onClose: () => void;
  closeOnEscape?: boolean;
  children: ReactNode;
}) {
  const { mode } = useLayout();

  useEffect(() => {
    if (!closeOnEscape) return;
    if (mode !== 'medium' && mode !== 'wide') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeOnEscape, mode, onClose]);

  return (
    <div className="sheet-backdrop" role="presentation" onClick={onClose}>
      <div className="sheet" role="dialog" data-testid={testId} onClick={(event) => event.stopPropagation()}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}
