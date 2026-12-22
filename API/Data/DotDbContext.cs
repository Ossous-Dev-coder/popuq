using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;

namespace Dot.Data;

public sealed class DotDbContext(DbContextOptions<DotDbContext> options)
    : IdentityDbContext(options)
{
    public DbSet<Conversation> Conversations => Set<Conversation>();
    public DbSet<ConversationTurn> ConversationTurns => Set<ConversationTurn>();

    protected override void OnModelCreating(ModelBuilder builder)
    {
        base.OnModelCreating(builder);

        builder.Entity<Conversation>()
            .HasOne(conversation => conversation.Owner)
            .WithMany()
            .HasForeignKey(conversation => conversation.OwnerId)
            .OnDelete(DeleteBehavior.Cascade);
        builder.Entity<Conversation>()
            // Match the owner's history order, using the ID to break ties in activity time.
            .HasIndex(conversation => new { conversation.OwnerId, conversation.UpdatedAt, conversation.Id });
        builder.Entity<Conversation>()
            .HasMany(conversation => conversation.Turns)
            .WithOne()
            .HasForeignKey(turn => turn.ConversationId);
        builder.Entity<ConversationTurn>()
            // Concurrent retries must share one turn. The controller handles violations of this index.
            .HasIndex(turn => new { turn.ConversationId, turn.RequestId })
            .IsUnique();
        builder.Entity<ConversationTurn>()
            .HasIndex(turn => new { turn.ConversationId, turn.Id });
    }
}
