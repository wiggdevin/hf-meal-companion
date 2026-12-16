import SwiftUI
import AVKit
import MealCore
import MealAPI

/// Single-active-player controller for the paged TikTok-style JADOS vertical feed.
@MainActor
@Observable
final class FeedPlayerController {
    private(set) var activePostId: String?
    private(set) var player: AVPlayer?
    var isMuted = false {
        didSet { player?.isMuted = isMuted }
    }
    private var loopTask: Task<Void, Never>?

    func activate(post: SocialPost?) {
        guard let post, post.mediaType == .video, let url = URL(string: post.mediaUrl) else {
            stop()
            activePostId = post?.id
            return
        }
        if activePostId == post.id, let player {
            player.play()
            return
        }
        stop()
        activePostId = post.id
        let item = AVPlayerItem(url: url)
        let newPlayer = AVPlayer(playerItem: item)
        newPlayer.isMuted = isMuted
        newPlayer.actionAtItemEnd = .none
        self.player = newPlayer
        newPlayer.play()

        loopTask = Task { @MainActor [weak newPlayer] in
            for await _ in NotificationCenter.default.notifications(named: .AVPlayerItemDidPlayToEndTime, object: item) {
                guard !Task.isCancelled, let newPlayer else { break }
                await newPlayer.seek(to: .zero)
                newPlayer.play()
            }
        }
    }

    func togglePlayPause() {
        guard let player else { return }
        if player.timeControlStatus == .playing {
            player.pause()
        } else {
            player.play()
        }
    }

    func stop() {
        loopTask?.cancel()
        loopTask = nil
        player?.pause()
        player = nil
    }
}

/// TikTok-style paged vertical feed for the JADOS community (Sweet vs Salty, For You, Following, Circles).
public struct SocialFeedView: SwiftUI.View {
    @Bindable var model: CompanionModel

    @State private var filter: SocialFeedFilter = .forYou
    @State private var circles: [SocialCircle] = []
    @State private var selectedCircleSlug: String?
    @State private var cityQuery = ""
    @State private var appliedCity = ""
    @State private var posts: [SocialPost] = []
    @State private var nextCursor: String?
    @State private var activePostId: String?
    @State private var isLoading = false
    @State private var errorMessage: String?
    @State private var noticeMessage: String?
    @State private var playerController = FeedPlayerController()

    @State private var showSignIn = false
    @State private var showComposer = false
    @State private var commentsPost: SocialPost?
    @State private var sharePost: SocialPost?
    @State private var recipePost: SocialPost?
    @State private var reportTarget: SocialPost?
    @State private var reportReason = "Unsafe or inaccurate eating content"
    @State private var showReportAlert = false

    public init(model: CompanionModel) { self.model = model }

    public var body: some SwiftUI.View {
        VStack(spacing: 0) {
            filterHeader
            if !model.isSignedIn {
                signedOutView
            } else {
                feedBody
            }
        }
        .background(HarvestTheme.groundDark.ignoresSafeArea(edges: .bottom))
        .navigationTitle("JADOS")
        #if os(iOS)
        .toolbarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            ToolbarItemGroup(placement: .primaryAction) {
                if model.isSignedIn {
                    Button {
                        showComposer = true
                    } label: {
                        Image(systemName: "plus.circle.fill")
                            .accessibleTouchTarget()
                            .accessibilityLabel("Create post")
                            .accessibilityHint("Opens the post composer")
                    }
                    NavigationLink {
                        SocialMessagesView(model: model)
                    } label: {
                        Image(systemName: "paperplane")
                            .accessibleTouchTarget()
                            .accessibilityLabel("Messages")
                            .accessibilityHint("Opens your direct messages inbox")
                    }
                    NavigationLink {
                        SocialProfileView(model: model)
                    } label: {
                        Image(systemName: "person.crop.circle")
                            .accessibleTouchTarget()
                            .accessibilityLabel("Social profile")
                            .accessibilityHint("Opens your JADOS profile, tribe, and circles")
                    }
                }
                SettingsToolbarButton(model: model)
            }
        }
        .task(id: "\(model.accountEpoch)-\(model.isSignedIn)") {
            if model.isSignedIn {
                await reloadFeed()
            } else {
                posts = []
                playerController.stop()
            }
        }
        .onDisappear {
            playerController.stop()
        }
        .onChange(of: activePostId) { _, newId in
            let current = posts.first(where: { $0.id == newId })
            playerController.activate(post: current)
            if let newId, posts.last?.id == newId, nextCursor != nil {
                Task { await loadMore() }
            }
        }
        .sheet(isPresented: $showSignIn) {
            SignInView(
                model: model,
                dismissLabel: "Cancel",
                onDismiss: { showSignIn = false },
                onSignedIn: { showSignIn = false }
            )
        }
        .sheet(isPresented: $showComposer) {
            NavigationStack {
                SocialComposerView(model: model) { created in
                    posts.insert(created, at: 0)
                    activePostId = created.id
                    playerController.activate(post: created)
                    showComposer = false
                }
            }
        }
        .sheet(item: $commentsPost) { post in
            NavigationStack {
                SocialCommentsSheet(model: model, post: post) { delta in
                    if let idx = posts.firstIndex(where: { $0.id == post.id }) {
                        posts[idx].commentsCount += delta
                    }
                }
            }
        }
        .sheet(item: $sharePost) { post in
            NavigationStack {
                SharePostToDMSheet(model: model, post: post) {
                    noticeMessage = "Shared @\(post.authorHandle)'s post via DM."
                    sharePost = nil
                }
            }
        }
        .sheet(item: $recipePost) { post in
            if let recipe = post.recipe {
                NavigationStack {
                    RecipeDetailSheet(post: post, recipe: recipe)
                }
            }
        }
        .alert("Report post", isPresented: $showReportAlert, presenting: reportTarget) { post in
            TextField("Reason", text: $reportReason)
            Button("Submit report", role: .destructive) {
                Task { await report(post, reason: reportReason) }
            }
            Button("Cancel", role: .cancel) {}
        } message: { post in
            SwiftUI.Text("Report @\(post.authorHandle)'s post for moderation review.")
        }
    }

    private var filterHeader: some SwiftUI.View {
        VStack(spacing: HarvestTheme.S.xs) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: HarvestTheme.S.sm) {
                    ForEach(SocialFeedFilter.allCases) { item in
                        let selected = filter == item
                        Button {
                            filter = item
                            Task { await reloadFeed() }
                        } label: {
                            SwiftUI.Text(item.title)
                                .typeStyle(HarvestTokens.Typography.labelMd)
                                .padding(.horizontal, HarvestTheme.S.md)
                                .accessibleTouchTarget()
                                .foregroundStyle(selected ? HarvestTheme.ground : HarvestTheme.ink)
                                .background(selected ? HarvestTheme.ink : HarvestTheme.recess, in: Capsule())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : [.isButton])
                        .accessibilityValue(selected ? "Selected" : "")
                    }
                }
                .padding(.horizontal, HarvestTheme.S.md)
            }

            if filter == .circles, !circles.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: HarvestTheme.S.xs) {
                        ForEach(circles) { circle in
                            let key = circle.slug ?? circle.id
                            let isSelected = (selectedCircleSlug ?? circles.first(where: \.isMember)?.slug ?? circles.first?.slug) == key
                            Button {
                                selectedCircleSlug = key
                                Task { await reloadFeed() }
                            } label: {
                                SwiftUI.Text(circle.name)
                                    .typeStyle(HarvestTokens.Typography.eyebrowSm)
                                    .padding(.horizontal, HarvestTheme.S.md)
                                    .accessibleTouchTarget()
                                    .foregroundStyle(isSelected ? HarvestTheme.ground : HarvestTheme.ink)
                                    .background(isSelected ? HarvestTheme.clay : HarvestTheme.recess, in: Capsule())
                            }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : [.isButton])
                            .accessibilityValue(isSelected ? "Selected" : "")
                        }
                    }
                    .padding(.horizontal, HarvestTheme.S.md)
                }
            }

            AdaptiveStack(spacing: HarvestTheme.S.sm) {
                HStack(spacing: HarvestTheme.S.xs) {
                    Image(systemName: "mappin.and.ellipse")
                        .foregroundStyle(HarvestTheme.textMuted)
                        .accessibilityHidden(true)
                    TextField(
                        "",
                        text: $cityQuery,
                        prompt: SwiftUI.Text("Filter by city (e.g. LA)").foregroundStyle(HarvestTheme.textMuted)
                    )
                    .autocorrectionDisabled()
                    .foregroundStyle(HarvestTheme.ink)
                    .accessibilityLabel("Filter by city")
                    .onSubmit {
                        appliedCity = cityQuery.trimmingCharacters(in: .whitespacesAndNewlines)
                        Task { await reloadFeed() }
                    }
                    if !cityQuery.isEmpty {
                        Button {
                            cityQuery = ""
                            appliedCity = ""
                            Task { await reloadFeed() }
                        } label: {
                            Image(systemName: "xmark.circle.fill")
                                .foregroundStyle(HarvestTheme.textMuted)
                                .accessibleTouchTarget()
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Clear city filter")
                    }
                }
                .padding(.horizontal, HarvestTheme.S.md)
                .frame(minHeight: HarvestTheme.S.touchTarget)
                .background(HarvestTheme.field, in: Capsule())

                Button {
                    appliedCity = cityQuery.trimmingCharacters(in: .whitespacesAndNewlines)
                    Task { await reloadFeed() }
                } label: {
                    SwiftUI.Text("Go")
                        .typeStyle(HarvestTokens.Typography.labelMd)
                        .padding(.horizontal, HarvestTheme.S.md)
                        .accessibleTouchTarget()
                        .foregroundStyle(HarvestTheme.ink)
                        .background(HarvestTheme.recess, in: Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Apply city filter")
            }
            .padding(.horizontal, HarvestTheme.S.md)
        }
        .padding(.vertical, HarvestTheme.S.sm)
        .background(HarvestTheme.ground)
    }

    private var signedOutView: some SwiftUI.View {
        ScrollView {
            VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                Eyebrow("Just A Dash Of Sugar")
                SwiftUI.Text("Join the JADOS Feed")
                    .typeStyle(HarvestTokens.Typography.headingSm)
                    .foregroundStyle(HarvestTheme.ink)
                SwiftUI.Text("Sign in to watch Sweet & Salty meal reels, save recipes, join city circles, and share verified Flex Chips.")
                    .typeStyle(HarvestTokens.Typography.bodyMd)
                    .foregroundStyle(HarvestTheme.textSecondary)
                Button {
                    showSignIn = true
                } label: {
                    SwiftUI.Text("Sign in")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(PillButtonStyle())
            }
            .harvestCard()
            .padding(HarvestTheme.S.lg)
        }
        .background(HarvestTheme.ground)
    }

    @ViewBuilder
    private var feedBody: some SwiftUI.View {
        if model.sessionNeedsReauth {
            ReauthPromptBanner(pendingCount: model.pendingCount) {
                showSignIn = true
            }
            .padding(HarvestTheme.S.md)
            .background(HarvestTheme.ground)
        }
        if let noticeMessage {
            StatusBanner(noticeMessage, tone: .info)
                .padding(.horizontal, HarvestTheme.S.md)
                .padding(.top, HarvestTheme.S.xs)
        }
        if let errorMessage {
            StatusBanner(errorMessage, tone: .error)
                .padding(.horizontal, HarvestTheme.S.md)
                .padding(.top, HarvestTheme.S.xs)
        }

        if isLoading && posts.isEmpty {
            VStack(spacing: HarvestTheme.S.md) {
                Spacer()
                ProgressView().tint(HarvestTheme.bone)
                SwiftUI.Text("Loading JADOS feed…")
                    .typeStyle(HarvestTokens.Typography.bodyMd)
                    .foregroundStyle(HarvestTheme.bone)
                Spacer()
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if posts.isEmpty {
            VStack(spacing: HarvestTheme.S.md) {
                Spacer()
                VStack(alignment: .leading, spacing: HarvestTheme.S.md) {
                    Eyebrow(filter.title)
                    SwiftUI.Text("No posts here yet")
                        .typeStyle(HarvestTokens.Typography.headingSm)
                        .foregroundStyle(HarvestTheme.ink)
                    SwiftUI.Text(appliedCity.isEmpty
                                 ? "Be the first in your tribe to share a meal photo or video."
                                 : "No posts matched city “\(appliedCity)”. Clear the city filter or post something local.")
                        .typeStyle(HarvestTokens.Typography.bodyMd)
                        .foregroundStyle(HarvestTheme.textSecondary)
                    HStack(spacing: HarvestTheme.S.sm) {
                        Button("Create Post") { showComposer = true }
                            .buttonStyle(PillButtonStyle())
                        Button("Refresh") { Task { await reloadFeed() } }
                            .buttonStyle(PillButtonStyle(prominent: false))
                    }
                }
                .harvestCard()
                .padding(HarvestTheme.S.lg)
                Spacer()
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(HarvestTheme.ground)
        } else {
            GeometryReader { geo in
                ScrollView(.vertical, showsIndicators: false) {
                    LazyVStack(spacing: 0) {
                        ForEach(posts) { post in
                            SocialFeedPostCard(
                                post: post,
                                isActive: activePostId == post.id || (activePostId == nil && posts.first?.id == post.id),
                                player: activePostId == post.id ? playerController.player : nil,
                                isMuted: playerController.isMuted,
                                onTogglePlay: { playerController.togglePlayPause() },
                                onToggleMute: { playerController.isMuted.toggle() },
                                onLike: { Task { await toggleLike(post) } },
                                onSave: { Task { await toggleSave(post) } },
                                onComment: { commentsPost = post },
                                onShareDM: { sharePost = post },
                                onOpenRecipe: { recipePost = post },
                                onFollowToggle: { Task { await toggleFollow(post) } },
                                onReport: {
                                    reportTarget = post
                                    showReportAlert = true
                                },
                                onBlock: { Task { await blockAuthor(post) } }
                            )
                            .frame(width: geo.size.width, height: max(420, geo.size.height))
                            .id(post.id)
                        }
                    }
                    .scrollTargetLayout()
                }
                .scrollTargetBehavior(.paging)
                .scrollPosition(id: $activePostId)
            }
        }
    }

    // MARK: - Actions

    private func reloadFeed() async {
        isLoading = true
        errorMessage = nil
        noticeMessage = nil
        defer { isLoading = false }
        do {
            let api = try model.apiClient()
            var activeCircle: String? = nil
            if filter == .circles {
                if circles.isEmpty {
                    circles = (try? await api.fetchSocialCircles()) ?? []
                }
                activeCircle = selectedCircleSlug
                    ?? circles.first(where: \.isMember)?.slug
                    ?? circles.first?.slug
                    ?? circles.first?.id
                selectedCircleSlug = activeCircle
            }
            let response = try await api.fetchSocialFeed(
                filter: filter,
                circle: activeCircle,
                city: appliedCity.isEmpty ? nil : appliedCity
            )
            posts = response.posts
            nextCursor = response.nextCursor
            if let first = posts.first {
                activePostId = first.id
                playerController.activate(post: first)
            } else {
                activePostId = nil
                playerController.stop()
            }
        } catch let apiError as MealAPIError {
            if apiError.isAuthFailure { model.noteAPIError(apiError) }
            errorMessage = friendlyError(apiError)
        } catch {
            errorMessage = UserErrorFormatter.format(error, subject: "Community", fallback: "Couldn't load the community feed. Try again.")
        }
    }

    private func loadMore() async {
        guard let cursor = nextCursor, !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        do {
            let api = try model.apiClient()
            let response = try await api.fetchSocialFeed(
                filter: filter,
                circle: filter == .circles ? selectedCircleSlug : nil,
                city: appliedCity.isEmpty ? nil : appliedCity,
                cursor: cursor
            )
            let existing = Set(posts.map(\.id))
            let newItems = response.posts.filter { !existing.contains($0.id) }
            posts.append(contentsOf: newItems)
            nextCursor = response.nextCursor
        } catch {
            // Keep existing feed visible on pagination failures.
        }
    }

    private func toggleLike(_ post: SocialPost) async {
        let postID = post.id
        guard let optimistic = SocialFeedMutationHelper.beginLikeToggle(posts: &posts, postID: postID) else { return }
        do {
            let api = try model.apiClient()
            let reply = try await api.interactSocialPost(
                postId: postID,
                request: SocialInteractionRequest(action: optimistic.wasLiked ? .unlike : .like)
            )
            SocialFeedMutationHelper.finishLikeToggle(
                posts: &posts,
                postID: postID,
                serverIsLiked: reply.isLiked
            )
        } catch {
            SocialFeedMutationHelper.rollbackLikeToggle(
                posts: &posts,
                postID: postID,
                snapshot: optimistic
            )
            handleInteractionError(error)
        }
    }

    private func toggleSave(_ post: SocialPost) async {
        let postID = post.id
        switch SocialFeedMutationHelper.beginSaveRecipe(posts: &posts, postID: postID) {
        case .missing:
            return
        case .alreadySaved:
            noticeMessage = "Already saved to your JADOS recipes."
            return
        case .noRecipe:
            noticeMessage = "Only posts with an attached recipe can be saved."
            return
        case .started(let optimistic):
            do {
                let api = try model.apiClient()
                let reply = try await api.interactSocialPost(
                    postId: postID,
                    request: SocialInteractionRequest(action: .saveRecipe)
                )
                SocialFeedMutationHelper.finishSaveRecipe(
                    posts: &posts,
                    postID: postID,
                    serverIsSaved: reply.isSaved
                )
                noticeMessage = "Saved recipe to your collection."
            } catch {
                SocialFeedMutationHelper.rollbackSaveRecipe(
                    posts: &posts,
                    postID: postID,
                    snapshot: optimistic
                )
                handleInteractionError(error)
            }
        }
    }

    private func toggleFollow(_ post: SocialPost) async {
        let postID = post.id
        let authorID = posts.first(where: { $0.id == postID })?.authorId ?? post.authorId
        let wasFollowing = posts.first(where: { $0.id == postID })?.isFollowingAuthor ?? post.isFollowingAuthor
        SocialFeedMutationHelper.applyFollowState(posts: &posts, authorID: authorID, isFollowing: !wasFollowing)
        do {
            let api = try model.apiClient()
            let reply = try await api.interactSocialPost(
                postId: postID,
                request: SocialInteractionRequest(
                    action: wasFollowing ? .unfollow : .follow
                )
            )
            if let isFollowing = reply.isFollowing {
                SocialFeedMutationHelper.applyFollowState(posts: &posts, authorID: authorID, isFollowing: isFollowing)
            }
        } catch {
            SocialFeedMutationHelper.applyFollowState(posts: &posts, authorID: authorID, isFollowing: wasFollowing)
            handleInteractionError(error)
        }
    }

    private func report(_ post: SocialPost, reason: String) async {
        let postID = post.id
        do {
            let api = try model.apiClient()
            _ = try await api.interactSocialPost(
                postId: postID,
                request: SocialInteractionRequest(action: .report, reason: reason)
            )
            noticeMessage = "Reported post for review."
        } catch {
            handleInteractionError(error)
        }
    }

    private func blockAuthor(_ post: SocialPost) async {
        let postID = post.id
        let authorID = posts.first(where: { $0.id == postID })?.authorId ?? post.authorId
        let authorHandle = posts.first(where: { $0.id == postID })?.authorHandle ?? post.authorHandle
        do {
            let api = try model.apiClient()
            _ = try await api.interactSocialPost(
                postId: postID,
                request: SocialInteractionRequest(action: .block)
            )
            posts.removeAll { $0.authorId == authorID }
            if let activePostId, let activePost = posts.first(where: { $0.id == activePostId }) {
                playerController.activate(post: activePost)
            } else if let next = posts.first {
                activePostId = next.id
                playerController.activate(post: next)
            } else {
                activePostId = nil
                playerController.stop()
            }
            noticeMessage = "Blocked @\(authorHandle)."
        } catch {
            handleInteractionError(error)
        }
    }

    private func handleInteractionError(_ error: Error) {
        if let apiError = error as? MealAPIError {
            if apiError.isAuthFailure { model.noteAPIError(apiError) }
            errorMessage = friendlyError(apiError)
        } else {
            errorMessage = UserErrorFormatter.format(error, subject: "Community", fallback: "Couldn't complete that action. Try again.")
        }
    }

    private func friendlyError(_ error: MealAPIError) -> String {
        error.userMessage(subject: "Community", fallback: "Couldn't complete that action. Try again.")
    }
}

private struct SocialFeedPostCard: SwiftUI.View {
    let post: SocialPost
    let isActive: Bool
    let player: AVPlayer?
    let isMuted: Bool
    let onTogglePlay: () -> Void
    let onToggleMute: () -> Void
    let onLike: () -> Void
    let onSave: () -> Void
    let onComment: () -> Void
    let onShareDM: () -> Void
    let onOpenRecipe: () -> Void
    let onFollowToggle: () -> Void
    let onReport: () -> Void
    let onBlock: () -> Void

    var body: some SwiftUI.View {
        ZStack(alignment: .bottom) {
            mediaLayer
            LinearGradient(
                colors: [Color.clear, Color.black.opacity(0.25), Color.black.opacity(0.82)],
                startPoint: .center,
                endPoint: .bottom
            )
            .allowsHitTesting(false)
            .accessibilityHidden(true)

            HStack(alignment: .bottom, spacing: HarvestTheme.S.md) {
                metadataColumn
                Spacer(minLength: HarvestTheme.S.sm)
                actionRail
            }
            .padding(HarvestTheme.S.lg)
        }
        .background(HarvestTheme.groundDark)
        .clipped()
    }

    @ViewBuilder
    private var mediaLayer: some SwiftUI.View {
        if post.mediaType == .video, let player, isActive {
            ZStack(alignment: .topTrailing) {
                VideoPlayer(player: player)
                    .onTapGesture(perform: onTogglePlay)
                    .accessibilityLabel("Meal video by @\(post.authorHandle)")
                    .accessibilityHint("Double tap to toggle playback")
                    .accessibilityAction(named: "Play or Pause", onTogglePlay)
                Button(action: onToggleMute) {
                    Image(systemName: isMuted ? "speaker.slash.fill" : "speaker.wave.2.fill")
                        .foregroundStyle(HarvestTheme.bone)
                        .accessibleTouchTarget()
                        .background(Color.black.opacity(0.55), in: Circle())
                }
                .padding(HarvestTheme.S.md)
                .accessibilityLabel(isMuted ? "Unmute video" : "Mute video")
            }
        } else if let previewString = ((post.mediaType == .video ? post.thumbnailUrl : nil) ?? (post.mediaUrl.isEmpty ? nil : post.mediaUrl)),
                  let url = URL(string: previewString) {
            ZStack {
                AsyncImage(url: url) { phase in
                    switch phase {
                    case .success(let image):
                        image
                            .resizable()
                            .scaledToFill()
                            .accessibilityLabel(post.mediaType == .video ? "Video thumbnail by @\(post.authorHandle)" : "Meal photo by @\(post.authorHandle)")
                    case .failure:
                        VStack(spacing: HarvestTheme.S.sm) {
                            Image(systemName: post.mediaType == .video ? "video.slash" : "photo")
                                .font(.largeTitle)
                                .accessibilityHidden(true)
                            SwiftUI.Text("Media unavailable")
                                .typeStyle(HarvestTokens.Typography.bodySm)
                        }
                        .foregroundStyle(HarvestTheme.ash)
                        .accessibilityElement(children: .combine)
                    default:
                        ProgressView()
                            .tint(HarvestTheme.bone)
                            .accessibilityLabel("Loading media")
                    }
                }
                if post.mediaType == .video {
                    Image(systemName: "play.circle.fill")
                        .font(.system(size: 52))
                        .foregroundStyle(HarvestTheme.bone.opacity(0.9))
                        .accessibilityHidden(true)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .clipped()
        } else {
            ZStack {
                LinearGradient(
                    colors: [
                        post.tribe == .sweet ? HarvestTokens.Palette.clay.swiftUI.opacity(0.45) : HarvestTheme.tealLink.opacity(0.55),
                        HarvestTheme.groundDark
                    ],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
                .accessibilityHidden(true)
                VStack(spacing: HarvestTheme.S.md) {
                    Image(systemName: post.mediaType == .recipe ? "fork.knife.circle.fill" : "sparkles")
                        .font(.system(size: 48))
                        .foregroundStyle(HarvestTheme.bone.opacity(0.85))
                        .accessibilityHidden(true)
                    if let title = post.recipe?.title {
                        SwiftUI.Text(title)
                            .typeStyle(HarvestTokens.Typography.displayMd)
                            .foregroundStyle(HarvestTheme.bone)
                            .multilineTextAlignment(.center)
                            .padding(.horizontal, HarvestTheme.S.xl)
                    }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }

    private var metadataColumn: some SwiftUI.View {
        VStack(alignment: .leading, spacing: HarvestTheme.S.sm) {
            AdaptiveStack(spacing: HarvestTheme.S.sm) {
                HStack(spacing: HarvestTheme.S.sm) {
                    SwiftUI.Text("@\(post.authorHandle)")
                        .typeStyle(HarvestTokens.Typography.headingSm)
                        .foregroundStyle(HarvestTheme.bone)
                        .accessibilityAddTraits(.isHeader)
                    JadasTribeBadge(post.tribe)
                }
                Button(action: onFollowToggle) {
                    SwiftUI.Text(post.isFollowingAuthor ? "Following" : "Follow")
                        .typeStyle(HarvestTokens.Typography.eyebrowSm)
                        .padding(.horizontal, HarvestTheme.S.md)
                        .accessibleTouchTarget()
                        .foregroundStyle(post.isFollowingAuthor ? HarvestTheme.bone : HarvestTheme.ink)
                        .background(post.isFollowingAuthor ? Color.white.opacity(0.2) : HarvestTheme.bone, in: Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(post.isFollowingAuthor ? "Following @\(post.authorHandle)" : "Follow @\(post.authorHandle)")
                .accessibilityHint(post.isFollowingAuthor ? "Double tap to unfollow" : "Double tap to follow")
            }

            let detailsSummary = HarvestAccessibility.socialPostDetailsSummary(
                city: post.city,
                caption: post.caption,
                tags: post.tags
            )
            if !detailsSummary.isEmpty {
                VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                    if let city = post.city, !city.isEmpty {
                        SwiftUI.Label(city, systemImage: "mappin.and.ellipse")
                            .typeStyle(HarvestTokens.Typography.bodySm)
                            .foregroundStyle(HarvestTheme.ash)
                    }

                    if !post.caption.isEmpty {
                        SwiftUI.Text(post.caption)
                            .typeStyle(HarvestTokens.Typography.bodyMd)
                            .foregroundStyle(HarvestTheme.bone)
                            .lineLimit(4)
                    }

                    if !post.tags.isEmpty {
                        SwiftUI.Text(post.tags.map { $0.hasPrefix("#") ? $0 : "#\($0)" }.joined(separator: " "))
                            .typeStyle(HarvestTokens.Typography.bodySm)
                            .foregroundStyle(HarvestTokens.Palette.tealEnd.swiftUI)
                            .lineLimit(2)
                    }
                }
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(detailsSummary)
            }

            AdaptiveStack(spacing: HarvestTheme.S.sm) {
                if let cost = post.formattedCost {
                    SwiftUI.Text(cost)
                        .typeStyle(HarvestTokens.Typography.eyebrowSm)
                        .foregroundStyle(HarvestTheme.ink)
                        .padding(.horizontal, HarvestTheme.S.sm)
                        .padding(.vertical, HarvestTheme.S.xs)
                        .background(HarvestTheme.bone, in: Capsule())
                        .accessibilityLabel("Meal cost \(cost)")
                }
                if let recipe = post.recipe {
                    Button {
                        onOpenRecipe()
                    } label: {
                        SwiftUI.Label("Recipe: \(recipe.title)", systemImage: "fork.knife")
                            .typeStyle(HarvestTokens.Typography.eyebrowSm)
                            .foregroundStyle(HarvestTheme.bone)
                            .padding(.horizontal, HarvestTheme.S.md)
                            .accessibleTouchTarget()
                            .background(Color.white.opacity(0.2), in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("Open recipe: \(recipe.title)")
                    .accessibilityHint("Shows ingredients, nutrition, and cooking steps")
                }
            }

            if !post.flexChips.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: HarvestTheme.S.xs) {
                        ForEach(post.flexChips) { chip in
                            HStack(spacing: 4) {
                                Image(systemName: chip.verified ? "checkmark.seal.fill" : "sparkles")
                                    .font(.caption2)
                                    .accessibilityHidden(true)
                                SwiftUI.Text(chip.formattedBadge)
                                    .typeStyle(HarvestTokens.Typography.eyebrowSm)
                            }
                            .foregroundStyle(HarvestTheme.bone)
                            .padding(.horizontal, HarvestTheme.S.sm)
                            .padding(.vertical, HarvestTheme.S.xs)
                            .background(HarvestTokens.Palette.tealLink.swiftUI.opacity(0.85), in: Capsule())
                            .accessibilityElement(children: .ignore)
                            .accessibilityLabel(chip.verified ? "Verified badge: \(chip.formattedBadge)" : chip.formattedBadge)
                        }
                    }
                }
            }
        }
    }

    private var actionRail: some SwiftUI.View {
        VStack(spacing: HarvestTheme.S.lg) {
            railButton(
                icon: post.isLiked ? "heart.fill" : "heart",
                tint: post.isLiked ? HarvestTokens.Palette.red.swiftUI : HarvestTheme.bone,
                count: post.likesCount,
                label: post.isLiked ? "Liked" : "Like",
                isSelected: post.isLiked,
                hint: post.isLiked ? "Double tap to unlike this post" : "Double tap to like this post",
                action: onLike
            )
            railButton(
                icon: "bubble.right.fill",
                tint: HarvestTheme.bone,
                count: post.commentsCount,
                label: "Comments",
                isSelected: false,
                hint: "Opens comments for this post",
                action: onComment
            )
            railButton(
                icon: post.isSaved ? "bookmark.fill" : "bookmark",
                tint: post.isSaved ? HarvestTokens.Palette.yellow.swiftUI : HarvestTheme.bone,
                count: post.savesCount,
                label: post.isSaved ? "Saved recipe" : "Save recipe",
                isSelected: post.isSaved,
                hint: "Saves this recipe to your collection",
                action: onSave
            )
            Button(action: onShareDM) {
                VStack(spacing: 2) {
                    Image(systemName: "paperplane.fill")
                        .font(.title3)
                        .accessibilityHidden(true)
                    SwiftUI.Text("DM")
                        .typeStyle(HarvestTokens.Typography.eyebrowSm)
                }
                .foregroundStyle(HarvestTheme.bone)
                .accessibleTouchTarget()
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Share to direct message")
            .accessibilityHint("Sends this post to another member")

            Menu {
                Button(post.isFollowingAuthor ? "Unfollow @\(post.authorHandle)" : "Follow @\(post.authorHandle)",
                       systemImage: "person.badge.plus",
                       action: onFollowToggle)
                Button("Report post", systemImage: "exclamationmark.bubble", role: .destructive, action: onReport)
                Button("Block @\(post.authorHandle)", systemImage: "hand.raised", role: .destructive, action: onBlock)
            } label: {
                Image(systemName: "ellipsis.circle.fill")
                    .font(.title3)
                    .foregroundStyle(HarvestTheme.bone)
                    .accessibleTouchTarget()
            }
            .accessibilityLabel("Post options")
            .accessibilityHint("Opens follow, report, and block actions")
        }
    }

    private func railButton(
        icon: String,
        tint: Color,
        count: Int,
        label: String,
        isSelected: Bool,
        hint: String,
        action: @escaping () -> Void
    ) -> some SwiftUI.View {
        Button(action: action) {
            VStack(spacing: 2) {
                Image(systemName: icon)
                    .font(.title3)
                    .foregroundStyle(tint)
                    .accessibilityHidden(true)
                SwiftUI.Text("\(count)")
                    .typeStyle(HarvestTokens.Typography.eyebrowSm)
                    .foregroundStyle(HarvestTheme.bone)
                    .monospacedDigit()
            }
            .accessibleTouchTarget()
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(label), \(count)")
        .accessibilityHint(hint)
        .accessibilityAddTraits(isSelected ? [.isButton, .isSelected] : [.isButton])
    }
}

private struct SocialCommentsSheet: SwiftUI.View {
    @Bindable var model: CompanionModel
    let post: SocialPost
    let onCommentCountDelta: (Int) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var comments: [SocialComment] = []
    @State private var draft = ""
    @State private var isLoading = false
    @State private var isSending = false
    @State private var errorMessage: String?

    var body: some SwiftUI.View {
        VStack(spacing: 0) {
            if let errorMessage {
                StatusBanner(errorMessage, tone: .error)
                    .padding(HarvestTheme.S.md)
            }
            List {
                if isLoading && comments.isEmpty {
                    ProgressView()
                } else if comments.isEmpty {
                    SwiftUI.Text("No comments yet. Start the conversation.")
                        .foregroundStyle(HarvestTheme.textMuted)
                } else {
                    ForEach(comments) { comment in
                        VStack(alignment: .leading, spacing: HarvestTheme.S.xs) {
                            HStack(spacing: HarvestTheme.S.xs) {
                                SwiftUI.Text("@\(comment.authorHandle)")
                                    .typeStyle(HarvestTokens.Typography.labelMd)
                                    .foregroundStyle(HarvestTheme.ink)
                                if let tribe = comment.tribe {
                                    JadasTribeBadge(tribe)
                                }
                            }
                            SwiftUI.Text(comment.body)
                                .typeStyle(HarvestTokens.Typography.bodyMd)
                                .foregroundStyle(HarvestTheme.textSecondary)
                        }
                        .padding(.vertical, HarvestTheme.S.xs)
                        .accessibilityElement(children: .combine)
                    }
                }
            }

            AdaptiveStack(horizontalAlignment: .trailing, verticalAlignment: .center, spacing: HarvestTheme.S.sm) {
                TextField("Add a comment…", text: $draft, axis: .vertical)
                    .lineLimit(1...3)
                    .padding(HarvestTheme.S.md)
                    .frame(minHeight: HarvestTheme.S.touchTarget)
                    .background(HarvestTheme.field, in: RoundedRectangle(cornerRadius: HarvestTheme.R.md, style: .continuous))
                    .accessibilityLabel("Add a comment")
                Button("Post") {
                    Task { await sendComment() }
                }
                .buttonStyle(PillButtonStyle())
                .disabled(isSending || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            .padding(HarvestTheme.S.md)
            .background(HarvestTheme.ground)
        }
        .navigationTitle("Comments")
        #if os(iOS)
        .toolbarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Close") { dismiss() }
            }
        }
        .task { await loadComments() }
    }

    private func loadComments() async {
        isLoading = true
        defer { isLoading = false }
        do {
            let api = try model.apiClient()
            comments = try await api.fetchSocialComments(postId: post.id)
        } catch let apiError as MealAPIError {
            errorMessage = apiError.description
        } catch {
            errorMessage = UserErrorFormatter.format(error, subject: "Community", fallback: "Couldn't load the community feed. Try again.")
        }
    }

    private func sendComment() async {
        let trimmed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return }
        isSending = true
        errorMessage = nil
        defer { isSending = false }
        do {
            let api = try model.apiClient()
            let created = try await api.createSocialComment(postId: post.id, body: trimmed)
            comments.append(created)
            draft = ""
            onCommentCountDelta(1)
        } catch let apiError as MealAPIError {
            errorMessage = apiError.description
        } catch {
            errorMessage = UserErrorFormatter.format(error, subject: "Community", fallback: "Couldn't load the community feed. Try again.")
        }
    }
}

private struct SharePostToDMSheet: SwiftUI.View {
    @Bindable var model: CompanionModel
    let post: SocialPost
    let onSent: () -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var recipientHandle = ""
    @State private var note = ""
    @State private var isSending = false
    @State private var errorMessage: String?

    var body: some SwiftUI.View {
        Form {
            Section("Share Post") {
                SwiftUI.Text("Sharing @\(post.authorHandle)'s post: “\(post.caption)”")
                    .typeStyle(HarvestTokens.Typography.bodySm)
                    .foregroundStyle(HarvestTheme.textSecondary)
                TextField("Recipient @handle", text: $recipientHandle)
                    .autocorrectionDisabled()
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    #endif
                TextField("Message (optional)", text: $note, axis: .vertical)
            }
            if let errorMessage {
                Section {
                    StatusBanner(errorMessage, tone: .error)
                }
            }
            Section {
                Button {
                    Task { await send() }
                } label: {
                    SwiftUI.Text(isSending ? "Sending…" : "Send Direct Message")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(PillButtonStyle())
                .disabled(isSending || recipientHandle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
        }
        .navigationTitle("Share to DM")
        #if os(iOS)
        .toolbarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Cancel") { dismiss() }
            }
        }
    }

    private func send() async {
        isSending = true
        errorMessage = nil
        defer { isSending = false }
        let handle = recipientHandle.trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: "@", with: "")
        let bodyText = note.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            let api = try model.apiClient()
            _ = try await api.sendSocialMessage(
                SocialMessageSendDTO(
                    recipientHandle: handle,
                    body: bodyText.isEmpty ? "Check out this JADOS meal!" : bodyText,
                    sharedPostId: post.id
                )
            )
            onSent()
        } catch let apiError as MealAPIError {
            errorMessage = apiError.description
        } catch {
            errorMessage = UserErrorFormatter.format(error, subject: "Community", fallback: "Couldn't load the community feed. Try again.")
        }
    }
}

private struct RecipeDetailSheet: SwiftUI.View {
    let post: SocialPost
    let recipe: SocialRecipeSummary
    @Environment(\.dismiss) private var dismiss

    var body: some SwiftUI.View {
        List {
            Section(recipe.title) {
                if let kcal = recipe.kcal {
                    LabeledContent("Calories", value: "\(Int(kcal.rounded())) kcal")
                }
                if let p = recipe.proteinG {
                    LabeledContent("Protein", value: "\(Int(p.rounded())) g")
                }
                if let c = recipe.carbsG {
                    LabeledContent("Carbs", value: "\(Int(c.rounded())) g")
                }
                if let f = recipe.fatG {
                    LabeledContent("Fat", value: "\(Int(f.rounded())) g")
                }
            }
            if !recipe.ingredients.isEmpty {
                Section("Ingredients") {
                    ForEach(Array(recipe.ingredients.enumerated()), id: \.offset) { _, ing in
                        if let g = ing.grams {
                            SwiftUI.Text("• \(ing.name) (\(Int(g.rounded())) g)")
                        } else {
                            SwiftUI.Text("• \(ing.name)")
                        }
                    }
                }
            }
            if !recipe.steps.isEmpty {
                Section("Steps") {
                    ForEach(Array(recipe.steps.enumerated()), id: \.offset) { idx, step in
                        SwiftUI.Text("\(idx + 1). \(step)")
                    }
                }
            }
        }
        .navigationTitle("@\(post.authorHandle)'s Recipe")
        #if os(iOS)
        .toolbarTitleDisplayMode(.inline)
        #endif
        .toolbar {
            ToolbarItem(placement: .cancellationAction) {
                Button("Done") { dismiss() }
            }
        }
    }
}

/// Pure ID-based optimistic feed state transitions so async handlers never retain array indices across `await`.
public enum SocialFeedMutationHelper: Sendable {
    public struct LikeSnapshot: Sendable, Hashable {
        public let wasLiked: Bool
        public let previousLikesCount: Int
    }

    public struct SaveSnapshot: Sendable, Hashable {
        public let wasSaved: Bool
        public let previousSavesCount: Int
    }

    public enum SaveBeginResult: Sendable, Hashable {
        case missing
        case alreadySaved
        case noRecipe
        case started(SaveSnapshot)
    }

    public static func beginLikeToggle(posts: inout [SocialPost], postID: String) -> LikeSnapshot? {
        guard let idx = posts.firstIndex(where: { $0.id == postID }) else { return nil }
        let snapshot = LikeSnapshot(wasLiked: posts[idx].isLiked, previousLikesCount: posts[idx].likesCount)
        posts[idx].isLiked.toggle()
        posts[idx].likesCount = max(0, snapshot.previousLikesCount + (snapshot.wasLiked ? -1 : 1))
        return snapshot
    }

    public static func finishLikeToggle(posts: inout [SocialPost], postID: String, serverIsLiked: Bool?) {
        guard let serverIsLiked,
              let idx = posts.firstIndex(where: { $0.id == postID }) else { return }
        posts[idx].isLiked = serverIsLiked
    }

    public static func rollbackLikeToggle(posts: inout [SocialPost], postID: String, snapshot: LikeSnapshot) {
        guard let idx = posts.firstIndex(where: { $0.id == postID }) else { return }
        posts[idx].isLiked = snapshot.wasLiked
        posts[idx].likesCount = snapshot.previousLikesCount
    }

    public static func beginSaveRecipe(posts: inout [SocialPost], postID: String) -> SaveBeginResult {
        guard let idx = posts.firstIndex(where: { $0.id == postID }) else { return .missing }
        if posts[idx].isSaved { return .alreadySaved }
        if posts[idx].recipe == nil { return .noRecipe }
        let snapshot = SaveSnapshot(wasSaved: posts[idx].isSaved, previousSavesCount: posts[idx].savesCount)
        posts[idx].isSaved = true
        posts[idx].savesCount = snapshot.previousSavesCount + 1
        return .started(snapshot)
    }

    public static func finishSaveRecipe(posts: inout [SocialPost], postID: String, serverIsSaved: Bool?) {
        guard let serverIsSaved,
              let idx = posts.firstIndex(where: { $0.id == postID }) else { return }
        posts[idx].isSaved = serverIsSaved
    }

    public static func rollbackSaveRecipe(posts: inout [SocialPost], postID: String, snapshot: SaveSnapshot) {
        guard let idx = posts.firstIndex(where: { $0.id == postID }) else { return }
        posts[idx].isSaved = snapshot.wasSaved
        posts[idx].savesCount = snapshot.previousSavesCount
    }

    public static func applyFollowState(posts: inout [SocialPost], authorID: String, isFollowing: Bool) {
        for idx in posts.indices where posts[idx].authorId == authorID {
            posts[idx].isFollowingAuthor = isFollowing
        }
    }
}
