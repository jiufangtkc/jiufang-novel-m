[... earlier output omitted: 771 lines, 25071 characters dropped from the start ...]
        return next;
      });
      dispatch({ type: 'SELECT_CARD', cardId: record.rootCardId });
      if (persisted) {
        setDeletedCards((prev) => prev.filter((r) => r.id !== record.id));
        const categoryName =
          categories.find((c) => c.id === record.category)?.name ?? '未知分類';
        actions.toast(restoredCardToast(record.title, categoryName));
      }
    } catch {
      // ignore
    } finally {
      restoringRecordIdsRef.current.delete(record.id);
    }
  };

  const handleRestoreFromList = async (record: DeletedCardRecord) => {
    if (restoringRecordIdsRef.current.has(record.id)) return;
    restoringRecordIdsRef.current.add(record.id);

    const restoredIds = [record.rootCardId, ...(record.cards ?? []).map((c) => c.id)];
    let persisted = true;
    try {
      if (projectId) {
        const result = await actions.restoreDeletedCard(projectId, record, {
          onPersistResult: (ok) => {
            persisted = ok;
          },
        });
        if (!result) return;
      }
      setDeletedIds((prev) => {
        const next = new Set(prev);
        for (const id of restoredIds) next.delete(id);
        return next;
      });
      if (persisted) {
        setDeletedCards((prev) => prev.filter((r) => r.id !== record.id));
        const categoryName =
          categories.find((c) => c.id === record.category)?.name ?? '未知分類';
        actions.toast(restoredCardToast(record.title, categoryName));
      }
    } catch {
      // ignore
    } finally {
      restoringRecordIdsRef.current.delete(record.id);
    }
  };

  const previewNode: ChapterNode | null = (() => {
    if (!project) return null;
    const treePlaceNodeId =
      typeof window !== 'undefined' && window.sessionStorage
        ? loadTreePlace(window.sessionStorage, project.id)?.nodeId
        : null;
    if (treePlaceNodeId) {
      const node = findNode(project.nodes, treePlaceNodeId);
      if (node && node.type !== 'folder' && node.content?.trim()) {
        return node;
      }
    }
    if (project.lastOpenedNodeId) {
      const node = findNode(project.nodes, project.lastOpenedNodeId);
      if (node && node.type !== 'folder' && node.content?.trim()) {
        return node;
      }
    }
    return findFirstContentNode(project.nodes);
  })();

  // 輔助渲染：分類清單（含最下方「最近刪除」入口與「整理分類」按鈕）
  const renderCategoryList = (selectedId: string | null) => (
    <div className="category-list-container" data-testid="category-list-container">
      {quickIdeaCategoryId ? (
        <p className="quick-idea-list-hint" data-testid="quick-idea-category-hint">
          {QUICK_IDEA_CATEGORY_LIST_HINT}
        </p>
      ) : null}
      <ul className="category-list" data-testid="category-list">
        {categories.map((cat) => {
          const count = countCardsInCategory(cards, cat.id);
          const isActive = !showDeletedCards && !isOrganizingCategories && selectedId === cat.id;
          return (
            <li key={cat.id}>
              <button
                type="button"
                className={isActive ? 'category-card is-active' : 'category-card'}
                onClick={() => {
                  setShowDeletedCards(false);
                  setIsOrganizingCategories(false);
                  handleSelectCategory(cat.id);
                }}
                aria-label={categoryRowAria(cat.name, count)}
                aria-current={isActive ? 'true' : undefined}
                data-testid={`category-row-${cat.id}`}
              >
                <span className="category-name">{cat.name}</span>
                <span className="category-count">{cardsCountLabel(count)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="category-list-bottom-section" data-testid="category-list-bottom-section">
        <button
          type="button"
          className={`category-card deleted-cards-entry${showDeletedCards ? ' is-active' : ''}`}
          onClick={handleOpenDeletedCards}
          aria-label={DELETED_CARDS_TITLE}
          aria-current={showDeletedCards ? 'true' : undefined}
          data-testid="recent-deleted-entry-btn"
        >
          <span className="category-name">
            <span className="deleted-entry-icon" aria-hidden="true">🗑</span>
            {DELETED_CARDS_TITLE}
          </span>
          {deletedCards.length > 0 && (
            <span className="category-count">{deletedCards.length}</span>
          )}
        </button>
      </div>
      <div className="cards-categories-footer" data-testid="cards-categories-footer">
        <button
          type="button"
          className="cards-organize-btn"
          onClick={() => {
            setOpenAddCategoryDialog(false);
            setIsOrganizingCategories(true);
            setShowDeletedCards(false);
          }}
          data-testid="organize-categories-btn"
        >
          <span>{ORGANIZE_CATEGORIES_BUTTON}</span>
        </button>
        <button
          type="button"
          className="cards-add-cat-btn"
          onClick={() => {
            setOpenAddCategoryDialog(true);
            setIsOrganizingCategories(true);
            setShowDeletedCards(false);
          }}
          data-testid="add-category-entry-btn"
        >
          <span>{ADD_CATEGORY_BUTTON}</span>
        </button>
      </div>
    </div>
  );

  // 輔助渲染：卡片清單
  const renderCardList = (rows: readonly VisibleCardRow[], selectedId: string | null) => (
    <ul className="card-list" data-testid="category-card-list">
      {rows.map((row) => {
        const visual = cardVisualStyles(row.card.color);
        const indentPx = Math.min(row.level, 2) * 16;
        const summary = cardContentPreviewPlainText(row.card.content);
        const isSelected = selectedId === row.card.id;

        const inlineStyle: React.CSSProperties = {
          marginLeft: `${indentPx}px`,
          ...(visual
            ? {
                borderLeft: visual.borderLeft,
                backgroundImage: visual.backgroundImage,
                backgroundColor: visual.backgroundColor,
              }
            : {}),
        };

        return (
          <li
            key={row.card.id}
            className={isSelected ? 'card-item is-active' : 'card-item'}
            style={inlineStyle}
            data-testid={`card-row-${row.card.id}`}
            data-level={row.level}
          >
            {row.hasChildren && (
              <button
                type="button"
                className="card-chevron-button"
                aria-label={
                  row.isExpanded
                    ? cardCollapseAria(row.card.title)
                    : cardExpandAria(row.card.title)
                }
                onClick={() => toggleCollapse(row.card.id)}
                data-testid={`card-toggle-${row.card.id}`}
              >
                <ChevronIcon expanded={row.isExpanded} size={18} />
              </button>
            )}
            <button
              type="button"
              className="card-item-button"
              onClick={() => handleSelectCard(row.card.id)}
              aria-label={cardDetailAria(row.card.title)}
              aria-current={isSelected ? 'true' : undefined}
              data-testid={`card-select-${row.card.id}`}
            >
              <span className="card-item-title">{displayCardTitle(row.card.title)}</span>
              {summary && <span className="card-item-summary">{summary}</span>}
            </button>
            {isQuickIdeaCategory && (
              <button
                type="button"
                className="quick-idea-move-button"
                onClick={() => setMovingCardId(row.card.id)}
                data-testid={`quick-idea-move-${row.card.id}`}
              >
                {QUICK_IDEA_MOVE_BUTTON}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );

  const timelineChapters = extractTimelineChapters(project.nodes);

  // 輔助渲染：卡片內容（整合 CardEditor、挑色、⋯選單與刪除）
  const renderCardDetail = (card: FileCard | DemoCard) => {
    const cardSubcards = cards
      .filter((c) => c.parent_id === card.id)
      .sort((a, b) => a.sort_order - b.sort_order || a.id.localeCompare(b.id));

    const draft = fromProps ? null : getCardDraft(projectId, card.id);
    const isTopLevelTimeline = card.category === CATEGORY_TIMELINE && !card.parent_id;
    return (
      <CardEditor
        key={`${card.id}:${editorMode}`}
        card={card}
        initialMode={initialEditorMode}
        initialPickingColor={pickingColor}
        mode={editorMode}
        initialDraft={draft}
        autoFocusTitle={titleFocusCardId === card.id}
        chapters={timelineChapters}
        onJumpToChapter={(chapterId, draftPayload) => {
          if (!projectId) return;
          if (editorMode === 'edit' && !fromProps) {
            saveCardDraft(projectId, card.id, draftPayload);
          }
          navigate(`/p/${projectId}/write/${chapterId}`);
        }}
        onDraftChange={
          fromProps ? undefined : (next) => saveCardDraft(projectId, card.id, next)
        }
        onModeChange={(nextMode) => {
          if (nextMode === 'edit' && !fromProps && !draft) {
            // 一進編輯就記下「編輯中」，沒改字就切走，回來也仍是編輯畫面
            saveCardDraft(projectId, card.id, {
              title: card.title,
              content: card.content,
              color: formatCardColorForSave(card.color || DEFAULT_CARD_COLOR),
              ...(isTopLevelTimeline
                ? {
                    storyTime: card.storyTime ?? '',
                    chapterId: card.chapterId ?? null,
                  }
                : {}),
            });
          }
          setEditorMode(nextMode);
          if (nextMode === 'preview') {
            setTitleFocusCardId(null);
            setPickingColor(false);
          }
        }}
        layoutMode={layoutMode}
        savedNotice={savedNotice}
        subcards={cardSubcards}
        onSelectSubcard={(subId) => handleSelectCard(subId)}
        onMoreActions={() => setShowCardMenu(true)}
        onDelete={() => setConfirmDeleteCardId(card.id)}
        onSave={(patch) => {
          if (projectId) {
            // 按「完成」才正式寫回這本書的這張卡片，寫回後清掉暫存
            actions.updateCard(projectId, card.id, patch);
            setSavedNotice(savedCardToast(patch.title));
            if (!fromProps) clearCardDraft(projectId, card.id);
          }
        }}
        onDone={() => {
          setEditorMode('preview');
          setPickingColor(false);
        }}
        onCancel={() => {
          // 「取消」是明確放棄這次修改，連同暫存一起清掉
          if (!fromProps) clearCardDraft(projectId, card.id);
          setEditorMode('preview');
          setPickingColor(false);
        }}
      />
    );
  };

  // WO-144／WO-166：選目標分類
  const renderMoveSheet = () => {
    const moving = cards.find((c) => c.id === movingCardId);
    if (!moving) return null;
    return (
      <QuickIdeaMoveSheet
        open
        targets={categories
          .filter((c) => c.id !== moving.category)
          .map((c) => ({ id: c.id, name: c.name }))}
        note={cards.some((c) => c.parent_id === moving.id) ? CARD_MOVE_SUBCARDS_NOTE : undefined}
        onPick={handleMoveCardToCategory}
        onClose={() => setMovingCardId(null)}
      />
    );
  };

  // 更多動作彈出面板（⋯選單），以及從選單或清單列打開的改分類
  const renderCardActionSheet = () => {
    if (movingCardId !== null) return renderMoveSheet();
    if (!showCardMenu || !currentCard) return null;
    return (
      <div
        className="card-action-sheet-backdrop"
        role="presentation"
        onClick={() => setShowCardMenu(false)}
        data-testid="card-action-sheet-backdrop"
      >
        <div
          className="card-action-sheet"
          role="dialog"
          aria-modal="true"
          data-testid="card-action-sheet"
          onClick={(e) => e.stopPropagation()}
        >
          <h3 className="card-action-sheet-title">{EDIT_CARD_MORE}</h3>
          <button
            type="button"
            className="card-action-sheet-item"
            onClick={() => handleAddSubCard(currentCard.id)}
            data-testid="card-menu-add-subcard-btn"
          >
            <span>{ADD_SUBCARD_BUTTON}</span>
          </button>
          <button
            type="button"
            className="card-action-sheet-item"
            onClick={() => handleDuplicateCard(currentCard.id)}
            data-testid="card-menu-duplicate-btn"
          >
            <span>{DUPLICATE_CARD_BUTTON}</span>
          </button>
          <button
            type="button"
            className="card-action-sheet-item"
            onClick={() => {
              setShowCardMenu(false);
              setMovingCardId(currentCard.id);
            }}
            data-testid="card-menu-move-btn"
          >
            <span>{CARD_MENU_MOVE_CATEGORY}</span>
          </button>
          <button
            type="button"
            className="card-action-sheet-item card-action-sheet-delete"
            onClick={() => {
              setShowCardMenu(false);
              setConfirmDeleteCardId(currentCard.id);
            }}
            data-testid="card-menu-delete-btn"
          >
            <span>{DELETE_CARD_BUTTON}</span>
          </button>
          <button
            type="button"
            className="card-action-sheet-item card-action-sheet-cancel"
            onClick={() => setShowCardMenu(false)}
            data-testid="card-menu-cancel-btn"
          >
            {EDIT_CARD_CANCEL}
          </button>
        </div>
      </div>
    );
  };

  // 刪除確認對話框
  const renderDeleteConfirmDialog = () => {
    if (!confirmDeleteCardId || !targetConfirmCard) return null;
    return (
      <div
        className="card-delete-dialog-backdrop"
        role="presentation"
        onClick={() => setConfirmDeleteCardId(null)}
        data-testid="card-delete-dialog-backdrop"
      >
        <div
          className="card-delete-dialog-card dialog"
          role="dialog"
          aria-modal="true"
          data-testid="card-delete-dialog"
          onClick={(e) => e.stopPropagation()}
        >
          <h2 className="card-delete-dialog-title">
            {deleteCardQuestion(targetConfirmCard.title)}
          </h2>
          {confirmSubcards.length > 0 && (
            <div className="card-delete-subcard-section" data-testid="card-delete-subcards-section">
              <p className="card-delete-subcard-alert" data-testid="delete-subcards-impact">
                {deleteSubcardsImpact(confirmSubcards.length)}
              </p>
              <ul className="card-delete-subcard-list" data-testid="delete-subcard-list">
                {confirmSubcards.map((sub) => (
                  <li key={sub.id}>{displayCardTitle(sub.title)}</li>
                ))}
              </ul>
            </div>
          )}
          <p className="card-delete-dialog-hint">{TREE_UNDO_HINT}</p>
          <p className="card-delete-dialog-hint">
            {deletedCardsListHint(getDeviceName(layoutMode, pointerMode))}
          </p>
          <div className="card-delete-dialog-actions delete-actions">
            <button
              type="button"
              className="card-delete-dialog-btn card-delete-dialog-cancel button secondary keep"
              onClick={() => setConfirmDeleteCardId(null)}
              data-testid="cancel-delete-card-btn"
            >
              {KEEP_CARD_BUTTON}
            </button>
            <button
              type="button"
              className="card-delete-dialog-btn card-delete-dialog-confirm button danger"
              onClick={() => handleConfirmDelete(targetConfirmCard.id)}
              data-testid="confirm-delete-card-btn"
            >
              {CONFIRM_DELETE_BUTTON}
            </button>
          </div>
        </div>
      </div>
    );
  };

  // 10 秒復原 Toast
  const renderUndoToast = () => {
    if (!undoState) return null;
    return (
      <div className="card-undo-toast" data-testid="card-undo-toast">
        <p className="card-undo-spoken" role="status" data-testid="card-undo-toast-spoken">
          {undoToastSpoken(undoState.title)}
        </p>
        <div className="card-undo-toast-info" aria-hidden="true">
          <span className="card-undo-toast-title" data-testid="card-undo-toast-title">
            {undoState.title}
          </span>
          <span className="card-undo-toast-sub" data-testid="card-undo-toast-sub">
            {undoCountdownText(undoState.remainingSeconds)}
          </span>
        </div>
        <button
          type="button"
          className="card-undo-btn"
          onClick={handleUndo}
          aria-label={UNDO_BUTTON}
          data-testid="card-undo-btn"
        >
          <span aria-hidden="true">↺</span>
          <span>{UNDO_BUTTON}</span>
        </button>
      </div>
    );
  };

  /* =========================================================================
     版面 ④ 寬版（wide，≥1024）：三層並排（分類｜卡片清單｜卡片內容）
     ========================================================================= */
  if (layoutMode === 'wide') {
    const listCards = currentCategory
      ? flattenVisibleCards(buildCardTree(cards, currentCategory.id), collapsedIds)
      : [];

    return (
      <div className="page cards-page cards-wide-view" data-testid="cards-screen" data-layout="wide">
        {/* 第 1 欄：分類清單 */}
        <section
          className={`cards-col cards-col-categories${isOrganizingCategories ? ' is-organizing' : ''}`}
          data-testid="cards-col-categories"
        >
          {isOrganizingCategories ? (
            <CategoryManager
              categories={categories}
              cards={cards as FileCard[]}
              onMoveUp={handleMoveCategoryUp}
              onMoveDown={handleMoveCategoryDown}
              onRename={handleRenameCategory}
              onDelete={handleDeleteCategory}
              onAddCategory={handleAddCategory}
              onDone={() => {
                setIsOrganizingCategories(false);
                setOpenAddCategoryDialog(false);
              }}
              openAddDialog={openAddCategoryDialog}
              layoutMode="wide"
            />
          ) : (
            <>
              <header className="topbar">
                <h2>{CARDS_COLUMN_CATEGORIES}</h2>
              </header>
              {isSampleNotice && (
                <div className="cards-file-notice" data-testid="cards-file-notice">
                  {SAMPLE_CARDS_NOTICE}
                </div>
              )}
              <div className="scroll-pane" key="category" {...placeMemory.bind('category')}>{renderCategoryList(selectedCategoryId)}</div>
            </>
          )}
        </section>

        {/* 第 2 欄：卡片清單或最近刪除清單 */}
        <section className="cards-col cards-col-list" data-testid="cards-col-list">
          {showDeletedCards ? (
            <DeletedCardsList
              deletedCards={deletedCards}
              categories={categories}
              onRestore={handleRestoreFromList}
              onBack={() => setShowDeletedCards(false)}
              device={getDeviceName('wide', pointerMode)}
              layoutMode="wide"
            />
          ) : (
            <>
              <header className="topbar">
                <h2>{currentCategory ? currentCategory.name : CARDS_COLUMN_CARDS}</h2>
                {currentCategory && (
                  <>
                    <span className="cards-count-label">
                      {cardsCountLabel(countCardsInCategory(cards, currentCategory.id))}
                    </span>
                    {renderAddCardButton()}
                  </>
                )}
              </header>
              {renderTimelineViewSwitch()}
              <div className="scroll-pane" key={`list-${selectedCategoryId ?? ''}`} {...placeMemory.bind('list')}>
                {currentCategory ? (
                  renderCategoryCardsPane(listCards, selectedCardId)
                ) : (
                  <div className="cards-empty-state">
                    <p className="empty-note">{CARDS_EMPTY_CATEGORY_HINT}</p>
                  </div>
                )}
              </div>
            </>
          )}
        </section>

        {/* 第 3 欄：卡片內容（內容區限寬約 720） */}
        <section className="cards-col cards-col-detail" data-testid="cards-col-detail">
          <header className="topbar">
            <h2>{CARDS_COLUMN_CONTENT}</h2>
          </header>
          <div className="scroll-pane card-detail-pane" key={`preview-${selectedCardId ?? ''}`} {...placeMemory.bind('preview')}>
            {!showDeletedCards && currentCard ? (
              renderCardDetail(currentCard)
            ) : (
              <div className="cards-empty-state">
                <p className="empty-note">{CARDS_EMPTY_CARD_HINT}</p>
              </div>
            )}
          </div>
        </section>

        {renderCardActionSheet()}
        {renderDeleteConfirmDialog()}
        {renderUndoToast()}
      </div>
    );
  }

  /* =========================================================================
     版面 ③ 中等（medium，600–1023）：兩欄並排（左欄分類、右欄卡片清單/內容）
     ========================================================================= */
  if (layoutMode === 'medium') {
    const listCards = currentCategory
      ? flattenVisibleCards(buildCardTree(cards, currentCategory.id), collapsedIds)
      : [];

    return (
      <div className="page cards-page cards-medium-view" data-testid="cards-screen" data-layout="medium">
        {/* 左欄：分類清單 */}
        <section
          className={`cards-col cards-col-categories${isOrganizingCategories ? ' is-organizing' : ''}`}
          data-testid="cards-col-categories"
        >
          {isOrganizingCategories ? (
            <CategoryManager
              categories={categories}
              cards={cards as FileCard[]}
              onMoveUp={handleMoveCategoryUp}
              onMoveDown={handleMoveCategoryDown}
              onRename={handleRenameCategory}
              onDelete={handleDeleteCategory}
              onAddCategory={handleAddCategory}
              onDone={() => {
                setIsOrganizingCategories(false);
                setOpenAddCategoryDialog(false);
              }}
              openAddDialog={openAddCategoryDialog}
              layoutMode="medium"
            />
          ) : (
            <>
              <header className="topbar">
                <h1>{CARDS_HEADING}</h1>
              </header>
              {isSampleNotice && (
                <div className="cards-file-notice" data-testid="cards-file-notice">
                  {SAMPLE_CARDS_NOTICE}
                </div>
              )}
              <div className="scroll-pane" key="category" {...placeMemory.bind('category')}>{renderCategoryList(selectedCategoryId)}</div>
            </>
          )}
        </section>

        {/* 右欄：卡片內容、卡片清單或最近刪除 */}
        <section className="cards-col cards-col-main" data-testid="cards-col-main">
          {showDeletedCards ? (
            <DeletedCardsList
              deletedCards={deletedCards}
              categories={categories}
              onRestore={handleRestoreFromList}
              onBack={() => setShowDeletedCards(false)}
              device={getDeviceName('medium', pointerMode)}
              layoutMode="medium"
            />
          ) : currentCard ? (
            <>
              <header className="topbar">
                <button
                  type="button"
                  className="icon-button"
                  aria-label={BACK_TO_CARDS_ARIA}
                  onClick={handleBackToCards}
                >
                  <BackIcon />
                </button>
                <h2>{currentCategory?.name ?? CARDS_HEADING}</h2>
              </header>
              <div className="scroll-pane card-detail-pane" key={`preview-${selectedCardId ?? ''}`} {...placeMemory.bind('preview')}>{renderCardDetail(currentCard)}</div>
            </>
          ) : currentCategory ? (
            <>
              <header className="topbar">
                <h2>{currentCategory.name}</h2>
                <span className="cards-count-label">
                  {cardsCountLabel(countCardsInCategory(cards, currentCategory.id))}
                </span>
                {renderAddCardButton()}
              </header>
              {renderTimelineViewSwitch()}
              <div className="scroll-pane" key={`list-${selectedCategoryId ?? ''}`} {...placeMemory.bind('list')}>
                {renderCategoryCardsPane(listCards, selectedCardId)}
              </div>
            </>
          ) : (
            <>
              <header className="topbar">
                <h2>{CARDS_COLUMN_CARDS}</h2>
              </header>
              <div className="scroll-pane cards-empty-state">
                <p className="empty-note">{CARDS_EMPTY_CATEGORY_HINT}</p>
              </div>
            </>
          )}
        </section>

        {renderCardActionSheet()}
        {renderDeleteConfirmDialog()}
        {renderUndoToast()}
      </div>
    );
  }

  /* =========================================================================
     版面 ② 手機橫拿（phone-landscape）：左側抽屜（讓位），正文讓位
     ========================================================================= */
  if (layoutMode === 'phone-landscape') {
    const listCards = currentCategory
      ? flattenVisibleCards(buildCardTree(cards, currentCategory.id), collapsedIds)
      : [];

    const handleCloseDrawer = () => {
      // WO-65：收起資料集抽屜就是回寫作，回到記住的那一章與位置
      navigate(projectId ? writeReturnPath(projectId, project.nodes) : '/');
    };

    return (
      <div
        className="page cards-page cards-landscape-view"
        data-testid="cards-screen"
        data-layout="phone-landscape"
      >
        <aside
          className={`cards-drawer-pane${editorMode === 'edit' || showDeletedCards || isOrganizingCategories ? ' is-full-width' : ''}`}
          data-testid="cards-drawer"
        >
          {isOrganizingCategories ? (
            <CategoryManager
              categories={categories}
              cards={cards as FileCard[]}
              onMoveUp={handleMoveCategoryUp}
              onMoveDown={handleMoveCategoryDown}
              onRename={handleRenameCategory}
              onDelete={handleDeleteCategory}
              onAddCategory={handleAddCategory}
              onDone={() => {
                setIsOrganizingCategories(false);
                setOpenAddCategoryDialog(false);
              }}
              openAddDialog={openAddCategoryDialog}
              layoutMode="phone-landscape"
            />
          ) : showDeletedCards ? (
            <DeletedCardsList
              deletedCards={deletedCards}
              categories={categories}
              onRestore={handleRestoreFromList}
              onBack={() => setShowDeletedCards(false)}
              device={getDeviceName('phone-landscape', pointerMode)}
              layoutMode="phone-landscape"
            />
          ) : currentCard ? (
            <>
              <header className="topbar writing-cards-header">
                <button
                  type="button"
                  className="icon-button"
                  aria-label={BACK_TO_CARDS_ARIA}
                  onClick={handleBackToCards}
                >
                  <BackIcon />
                </button>
                <h2 className="writing-cards-title">
                  <span className="writing-cards-badge">{CARDS_HEADING}</span>
                  <span className="writing-cards-sep">·</span>
                  <span>{currentCategory?.name ?? CARDS_HEADING}</span>
                </h2>
                <button
                  type="button"
                  className="icon-button writing-cards-close"
                  aria-label={CLOSE_CARDS_ARIA}
                  onClick={handleCloseDrawer}
                  data-testid="close-cards-drawer"
                >
                  <CloseIcon />
                </button>
              </header>
              {isSampleNotice && (
                <div className="cards-file-notice" data-testid="cards-file-notice">
                  {SAMPLE_CARDS_NOTICE}
                </div>
              )}
              <div className="scroll-pane card-detail-pane" key={`preview-${selectedCardId ?? ''}`} {...placeMemory.bind('preview')}>{renderCardDetail(currentCard)}</div>
            </>
          ) : currentCategory ? (
            <>
              <header className="topbar writing-cards-header">
                <button
                  type="button"
                  className="icon-button"
                  aria-label={BACK_TO_CATEGORIES_ARIA}
                  onClick={handleBackToCategories}
                >
                  <BackIcon />
                </button>
                <h2 className="writing-cards-title">
                  <span className="writing-cards-badge">{CARDS_HEADING}</span>
                  <span className="writing-cards-sep">·</span>
                  <span>{currentCategory.name}</span>
                </h2>
                {renderAddCardButton()}
                <button
                  type="button"
                  className="icon-button writing-cards-close"
                  aria-label={CLOSE_CARDS_ARIA}
                  onClick={handleCloseDrawer}
                  data-testid="close-cards-drawer"
                >
                  <CloseIcon />
                </button>
              </header>
              {isSampleNotice && (
                <div className="cards-file-notice" data-testid="cards-file-notice">
                  {SAMPLE_CARDS_NOTICE}
                </div>
              )}
              {renderTimelineViewSwitch()}
              <div className="scroll-pane" key={`list-${selectedCategoryId ?? ''}`} {...placeMemory.bind('list')}>
                {renderCategoryCardsPane(listCards, selectedCardId)}
              </div>
            </>
          ) : (
            <>
              <header className="topbar writing-cards-header">
                <div className="writing-cards-header-spacer" />
                <h2 className="writing-cards-title">{CARDS_HEADING}</h2>
                <button
                  type="button"
                  className="icon-button writing-cards-close"
                  aria-label={CLOSE_CARDS_ARIA}
                  onClick={handleCloseDrawer}
                  data-testid="close-cards-drawer"
                >
                  <CloseIcon />
                </button>
              </header>
              {isSampleNotice && (
                <div className="cards-file-notice" data-testid="cards-file-notice">
                  {SAMPLE_CARDS_NOTICE}
                </div>
              )}
              <div className="scroll-pane" key="category" {...placeMemory.bind('category')}>{renderCategoryList(selectedCategoryId)}</div>
            </>
          )}
        </aside>

        {/* 右側正文讓位區域（顯示本書真實內容，只能看不能改） */}
        <div className="cards-landscape-yield" data-testid="cards-landscape-yield">
          <div className="cards-manuscript-preview">
            {previewNode ? (
              <>
                <p className="hint cards-preview-heading" data-testid="cards-preview-heading">
                  {previewNode.title}
                </p>
                <div className="cards-preview-lead" data-testid="cards-preview-lead">
                  {previewNode.content}
                </div>
              </>
            ) : (
              <p className="hint cards-preview-empty" data-testid="cards-preview-empty">
                {CARDS_PREVIEW_EMPTY_HINT}
              </p>
            )}
          </div>
        </div>

        {renderCardActionSheet()}
        {renderDeleteConfirmDialog()}
        {renderUndoToast()}
      </div>
    );
  }

  /* =========================================================================
     版面 ① 手機直拿（phone-portrait）：整頁兩層（照現行架構）
     ========================================================================= */
  // 整理分類頁
  if (isOrganizingCategories) {
    return (
      <div className="page cards-page" data-testid="cards-screen" data-layout="phone-portrait">
        <CategoryManager
          categories={categories}
          cards={cards as FileCard[]}
          onMoveUp={handleMoveCategoryUp}
          onMoveDown={handleMoveCategoryDown}
          onRename={handleRenameCategory}
          onDelete={handleDeleteCategory}
          onAddCategory={handleAddCategory}
          onDone={() => {
            setIsOrganizingCategories(false);
            setOpenAddCategoryDialog(false);
          }}
          openAddDialog={openAddCategoryDialog}
          layoutMode="phone-portrait"
        />
        {renderCardActionSheet()}
        {renderDeleteConfirmDialog()}
        {renderUndoToast()}
      </div>
    );
  }

  // 最近刪除頁
  if (showDeletedCards) {
    return (
      <div className="page cards-page" data-testid="cards-screen" data-layout="phone-portrait">
        <DeletedCardsList
          deletedCards={deletedCards}
          categories={categories}
          onRestore={handleRestoreFromList}
          onBack={() => setShowDeletedCards(false)}
          device={getDeviceName('phone-portrait', pointerMode)}
          layoutMode="phone-portrait"
        />
        {renderCardActionSheet()}
        {renderDeleteConfirmDialog()}
        {renderUndoToast()}
      </div>
    );
  }

  // 第三層：卡片內容檢視（先看排版、編輯、⋯選單、刪除確認）
  if (currentCard) {
    const categoryName =
      currentCategory?.name ??
      categories.find((c) => c.id === currentCard.category)?.name ??
      CARDS_HEADING;

    return (
      <div className="page cards-page" data-testid="cards-screen" data-layout="phone-portrait">
        <header className="topbar">
          <button
            type="button"
            className="icon-button"
            aria-label={BACK_TO_CARDS_ARIA}
            onClick={handleBackToCards}
          >
            <BackIcon />
          </button>
          <h1>{categoryName}</h1>
        </header>

        {isSampleNotice && (
          <div className="cards-file-notice" data-testid="cards-file-notice">
            {SAMPLE_CARDS_NOTICE}
          </div>
        )}

        <div className="scroll-pane card-detail-pane" key={`preview-${selectedCardId ?? ''}`} {...placeMemory.bind('preview')}>{renderCardDetail(currentCard)}</div>

        {renderCardActionSheet()}
        {renderDeleteConfirmDialog()}
        {renderUndoToast()}
      </div>
    );
  }

  // 第二層：分類下的卡片清單
  if (currentCategory) {
    const cardTree = buildCardTree(cards, currentCategory.id);
    const rows = flattenVisibleCards(cardTree, collapsedIds);

    return (
      <div className="page cards-page" data-testid="cards-screen" data-layout="phone-portrait">
        <header className="topbar">
          <button
            type="button"
            className="icon-button"
            aria-label={BACK_TO_CATEGORIES_ARIA}
            onClick={handleBackToCategories}
          >
            <BackIcon />
          </button>
          <h1>{currentCategory.name}</h1>
          {renderAddCardButton()}
        </header>

        {isSampleNotice && (
          <div className="cards-file-notice" data-testid="cards-file-notice">
            {SAMPLE_CARDS_NOTICE}
          </div>
        )}

        {renderTimelineViewSwitch()}

        <div className="scroll-pane" key={`list-${selectedCategoryId ?? ''}`} {...placeMemory.bind('list')}>{renderCategoryCardsPane(rows, selectedCardId)}</div>

        {renderCardActionSheet()}
        {renderDeleteConfirmDialog()}
        {renderUndoToast()}
      </div>
    );
  }

  // 第一層：分類清單（含最下方「最近刪除」入口）
  return (
    <div className="page cards-page" data-testid="cards-screen" data-layout="phone-portrait">
      <header className="topbar">
        <h1>{CARDS_HEADING}</h1>
      </header>

      {isSampleNotice && (
        <div className="cards-file-notice" data-testid="cards-file-notice">
          {SAMPLE_CARDS_NOTICE}
        </div>
      )}

      <div className="scroll-pane" key="category" {...placeMemory.bind('category')}>{renderCategoryList(selectedCategoryId)}</div>

      {renderCardActionSheet()}
      {renderDeleteConfirmDialog()}
      {renderUndoToast()}
    </div>
  );
}
