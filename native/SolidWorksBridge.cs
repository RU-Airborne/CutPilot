// Read-only SolidWorks conversion. Built without shipping SolidWorks interop DLLs.
// At runtime use the interop assembly installed with the user's SolidWorks license.
using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using Microsoft.Win32;

[assembly: AssemblyFileVersion("0.5.1.0")]
class SolidWorksBridge
{
    static Assembly interop;
    static object sw;
    static string root;
    static HashSet<string> original = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    static Dictionary<string, string> repairedPaths =
        new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
    static bool exportBlocked, partialImport;
    static HashSet<string> warnings = new HashSet<string>(StringComparer.Ordinal);
    static JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 150 * 1024 * 1024 };
    static object Invoke(string type, object target, string name, BindingFlags flags, object[] args)
    {
        try
        {
            var contract = interop.GetType("SolidWorks.Interop.sldworks." + type, true);
            // MethodInfo uses the installed interop signature, including ref/out
            // integers. InvokeMember dispatches late-bound COM variants instead.
            if ((flags & BindingFlags.InvokeMethod) != 0)
                return contract.GetMethod(name).Invoke(target, args);
            var property = contract.GetProperty(name);
            if ((flags & BindingFlags.SetProperty) != 0)
            {
                property.SetValue(target, args[0], null);
                return null;
            }
            return property.GetValue(target, null);
        }
        catch (Exception failure)
        {
            var e = failure is TargetInvocationException ? failure.InnerException ?? failure : failure;
            if (!e.Data.Contains("operation"))
                e.Data["operation"] = type + "." + name;
            throw e;
        }
    }
    static object Call(string type, object target, string name, params object[] args)
    {
        return Invoke(type, target, name,
                      BindingFlags.InvokeMethod | BindingFlags.Public | BindingFlags.Instance |
                          BindingFlags.OptionalParamBinding,
                      args);
    }
    static object Get(string type, object target, string name)
    {
        return Invoke(type, target, name, BindingFlags.GetProperty, null);
    }
    static void Set(string type, object target, string name, object value)
    {
        Invoke(type, target, name, BindingFlags.SetProperty, new object[] { value });
    }
    static object[] Items(object value)
    {
        return value is Array ? ((Array)value).Cast<object>().ToArray() : new object[0];
    }
    static string Relative(string file)
    {
        var full = Path.GetFullPath(file);
        if (!full.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            throw new Exception("A SolidWorks reference is outside the downloaded repository: " +
                                Path.GetFileName(file) + ". Add it to the repository before importing.");
        if (!File.Exists(full))
            throw new Exception("Missing SolidWorks reference: " + Path.GetFileName(file));
        return full.Substring(root.Length + 1).Replace('\\', '/');
    }
    static string DocPath(object doc)
    {
        string path = (string)Call("IModelDoc2", doc, "GetPathName");
        return repairedPaths.ContainsKey(path) ? repairedPaths[path] : path;
    }
    static object[] Documents()
    {
        return Items(Call("ISldWorks", sw, "GetDocuments"));
    }
    static bool CanRepairProperties(int error)
    {
        return error == 2097152;
    }
    static string OpenError(string file, int error)
    {
        string name = Path.GetFileName(file);
        if ((error & 4194304) != 0)
            return "SolidWorks reports damaged model data in " + name +
                   ". Repair the file in SolidWorks and push the corrected version before importing.";
        if ((error & 2097152) != 0)
            return "SolidWorks could not repair the custom properties in " + name +
                   ". Open and repair the file in SolidWorks, then push the corrected version.";
        if ((error & 65536) != 0)
            return "Close the other copy of " + name + " in SolidWorks, then retry.";
        if ((error & 8388608) != 0)
            return "SolidWorks is busy. Finish the current operation or close its dialog, then retry.";
        if ((error & 262144) != 0)
            return "SolidWorks does not have enough memory to open " + name +
                   ". Close unused documents and retry.";
        if ((error & 8192) != 0)
            return name + " needs a newer version of SolidWorks.";
        if ((error & 2) != 0)
            return "SolidWorks could not find " + name +
                   " or one of its references. Include the referenced files in the repository.";
        return "SolidWorks could not open " + name + " (error " + error + ").";
    }
    static object OpenModel(string file, int type, string configuration)
    {
        object[] args = { file, type, type == 2 ? 67 : 3, configuration, 0, 0 };
        object doc = Call("ISldWorks", sw, "OpenDoc6", args);
        int error = Convert.ToInt32(args[4]);
        if (doc == null && CanRepairProperties(error))
        {
            // Only SolidWorks' custom-property repair is allowed. Its critical
            // repair replaces the feature tree with bodies, so leave that off.
            var spec = Call("ISldWorks", sw, "GetOpenDocSpec", file);
            Set("IDocumentSpecification", spec, "DocumentType", type);
            Set("IDocumentSpecification", spec, "ConfigurationName", configuration);
            Set("IDocumentSpecification", spec, "Silent", true);
            Set("IDocumentSpecification", spec, "ReadOnly", true);
            Set("IDocumentSpecification", spec, "UseLightWeightDefault", false);
            Set("IDocumentSpecification", spec, "LightWeight", false);
            Set("IDocumentSpecification", spec, "AutoRepair", true);
            Set("IDocumentSpecification", spec, "CriticalDataRepair", false);
            doc = Call("ISldWorks", sw, "OpenDoc7", spec);
            error = Convert.ToInt32(Get("IDocumentSpecification", spec, "Error"));
            if (doc != null)
            {
                string actual = Path.GetFullPath((string)Call("IModelDoc2", doc, "GetPathName"));
                if (original.Contains(actual))
                    throw new Exception("Close the existing repaired copy of " + Path.GetFileName(file) +
                                        " before retrying.");
                if (!actual.StartsWith(root + Path.DirectorySeparatorChar,
                                       StringComparison.OrdinalIgnoreCase) &&
                    !actual.StartsWith(Path.GetFullPath(Path.GetTempPath()),
                                       StringComparison.OrdinalIgnoreCase))
                    throw new Exception("SolidWorks returned a repaired file outside its temporary folder.");
                repairedPaths[actual] = file;
                warnings.Add("SolidWorks repaired custom-property data for " + Relative(file) +
                             " in CutPilot's temporary copy. Repository files were not changed.");
            }
        }
        if (doc == null)
            throw new Exception(OpenError(file, error));
        return doc;
    }
    static void LoadInterop()
    {
        var candidates = new List<string>();
        foreach (var process in Process.GetProcessesByName("SLDWORKS"))
            try
            {
                candidates.Add(Path.Combine(Path.GetDirectoryName(process.MainModule.FileName), "api",
                                            "redist", "SolidWorks.Interop.sldworks.dll"));
            }
            catch
            {
            }
        using (var key = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\SolidWorks"))
        {
            if (key != null)
                foreach (var name in key.GetSubKeyNames().OrderByDescending(s => s))
                    using (var setup = key.OpenSubKey(name + @"\Setup"))
                    {
                        var folder = setup == null ? null : setup.GetValue("SolidWorks Folder") as string;
                        if (!String.IsNullOrEmpty(folder))
                            candidates.Add(
                                Path.Combine(folder, "api", "redist", "SolidWorks.Interop.sldworks.dll"));
                    }
        }
        candidates.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
                                    "SOLIDWORKS Corp", "SOLIDWORKS", "api", "redist",
                                    "SolidWorks.Interop.sldworks.dll"));
        var dll = candidates.FirstOrDefault(File.Exists);
        if (dll == null)
            throw new Exception(
                "SolidWorks is not installed, or its API files are missing. Install SolidWorks on this Windows computer.");
        interop = Assembly.LoadFrom(dll);
    }
    static void Progress(string message, int completed = 0, int total = 0)
    {
        Console.Error.WriteLine(json.Serialize(new { message, completed, total }));
    }
    static Dictionary<string, string[]> dependencyCache =
        new Dictionary<string, string[]>(StringComparer.OrdinalIgnoreCase);
    static HashSet<string> uncertain = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

    static string Hash(Stream stream)
    {
        using (var hash = SHA256.Create()) return BitConverter.ToString(hash.ComputeHash(stream))
            .Replace("-", "");
    }
    static string StepKey(Dictionary<string, object> definition, Dictionary<string, object> versions,
                          string version)
    {
        if (definition.ContainsKey("embeddedTitle") || exportBlocked || partialImport || warnings.Count > 0)
            return null;
        var inputs = new List<string> { version, (string)definition["key"] };
        foreach (string file in (string[])definition["dependencies"])
        {
            object oid;
            if (uncertain.Contains(file) || !versions.TryGetValue(file, out oid))
                return null;
            inputs.Add(file);
            inputs.Add((string)oid);
        }
        using (var bytes = new MemoryStream(
                   System.Text.Encoding.UTF8.GetBytes(json.Serialize(inputs)))) return Hash(bytes);
    }
    static bool LoadStep(string file)
    {
        try
        {
            using (var stream = File.OpenRead(file)) return stream.Length > 0 &&
                File.ReadAllText(file + ".sha256") == Hash(stream);
        }
        catch (IOException)
        {
            return false;
        }
        catch (UnauthorizedAccessException)
        {
            return false;
        }
    }
    static void SaveStep(string file, string step)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.Copy(step, file, true);
            using (var stream = File.OpenRead(file)) File.WriteAllText(file + ".sha256", Hash(stream));
        }
        catch (IOException)
        {
        }
        catch (UnauthorizedAccessException)
        {
        }
    }
    static string[] Dependencies(string file)
    {
        string[] cached;
        if (dependencyCache.TryGetValue(file, out cached))
            return cached;
        var values = Items(Call("ISldWorks", sw, "GetDocumentDependencies2", file, true, true, false));
        var files = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { Relative(file) };
        for (int i = 1; i < values.Length; i += 2)
        {
            string reference = Convert.ToString(values[i]);
            // Dependency enumeration includes suppressed and embedded references.
            // Record available snapshot files; validate actual components after opening.
            if (Path.IsPathRooted(reference) && File.Exists(reference) &&
                Path.GetFullPath(reference).StartsWith(root + Path.DirectorySeparatorChar,
                                                       StringComparison.OrdinalIgnoreCase))
                files.Add(Relative(reference));
            else
                uncertain.Add(Relative(file));
        }
        return dependencyCache[file] = files.OrderBy(s => s, StringComparer.Ordinal).ToArray();
    }
    static void RelocateReferences(string start, string[] files)
    {
        var byName = files.ToLookup(Path.GetFileName, StringComparer.OrdinalIgnoreCase);
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var queue = new Queue<string>();
        queue.Enqueue(start);
        while (queue.Count > 0)
        {
            string document = queue.Dequeue();
            if (!seen.Add(document))
                continue;
            Progress("Checking references in " + Path.GetFileName(document));
            var references =
                Items(Call("ISldWorks", sw, "GetDocumentDependencies2", document, false, false, false));
            for (int i = 1; i < references.Length; i += 2)
            {
                string previous = Convert.ToString(references[i]);
                string normalized = previous.Replace('\\', '/');
                var candidates = byName[Path.GetFileName(normalized)].ToArray();
                // Prefer the longest repository-relative suffix, then a unique basename.
                var segments = normalized.Split('/');
                for (int n = segments.Length; n > 1; n--)
                {
                    string suffix = String.Join("/", segments.Skip(segments.Length - n));
                    var matches = candidates
                                      .Where(p => p.Replace('\\', '/').EndsWith(
                                                 "/" + suffix, StringComparison.OrdinalIgnoreCase))
                                      .ToArray();
                    if (matches.Length > 0)
                    {
                        candidates = matches;
                        break;
                    }
                }
                if (candidates.Length != 1)
                    continue;
                string next = candidates[0];
                if (!String.Equals(previous, next, StringComparison.OrdinalIgnoreCase))
                    Call("ISldWorks", sw, "ReplaceReferencedDocument", document, previous, next);
                if (next.EndsWith(".sldprt", StringComparison.OrdinalIgnoreCase) ||
                    next.EndsWith(".sldasm", StringComparison.OrdinalIgnoreCase))
                    queue.Enqueue(next);
            }
        }
    }
    static void CheckAssemblyFeatures(object doc)
    {
        // Standalone part export cannot represent assembly-level machining.
        var unsupported = new HashSet<string>(new[] { "Cut", "HoleWzd", "Fillet", "Chamfer", "Revolution",
                                                      "Extrusion", "SweepCut", "BlendCut", "DeleteBody" },
                                              StringComparer.OrdinalIgnoreCase);
        object feature = Call("IModelDoc2", doc, "FirstFeature");
        for (int i = 0; feature != null && i < 10000; i++)
        {
            if (unsupported.Contains((string)Call("IFeature", feature, "GetTypeName2")))
            {
                exportBlocked = true;
                warnings.Add(
                    "Assembly machining is missing from individual profiles. Import a SolidWorks STEP export to generate PDFs.");
                return;
            }
            feature = Call("IFeature", feature, "GetNextFeature");
        }
    }
    static double[][] Frame(object transform)
    {
        if (transform == null)
            return new[] { new[] { 0d, 0d, 0d }, new[] { 1d, 0d, 0d }, new[] { 0d, 1d, 0d },
                           new[] { 0d, 0d, 1d } };
        var utility = Call("ISldWorks", sw, "GetMathUtility");
        var points = new List<double[]>();
        foreach (var point in new[] { new[] { 0d, 0d, 0d }, new[] { .001, 0d, 0d }, new[] { 0d, .001, 0d },
                                      new[] { 0d, 0d, .001 } })
        {
            var math = Call("IMathUtility", utility, "CreatePoint", (object)point);
            var moved = Call("IMathPoint", math, "MultiplyTransform", transform);
            points.Add(Items(Get("IMathPoint", moved, "ArrayData"))
                           .Select(v => Convert.ToDouble(v) * 1000)
                           .ToArray());
        }
        return new[] { points[0], points[1].Select((v, i) => v - points[0][i]).ToArray(),
                       points[2].Select((v, i) => v - points[0][i]).ToArray(),
                       points[3].Select((v, i) => v - points[0][i]).ToArray() };
    }
    static object Prepare(Dictionary<string, object> request)
    {
        root = Path.GetFullPath((string)request["directory"]).TrimEnd(Path.DirectorySeparatorChar);
        string assembly = Path.GetFullPath(
            Path.Combine(root, ((string)request["assembly"]).Replace('/', Path.DirectorySeparatorChar)));
        Relative(assembly);
        string output = Path.GetFullPath((string)request["output"]);
        Directory.CreateDirectory(output);
        Progress("Connecting to SolidWorks");
        LoadInterop();
        try
        {
            sw = Marshal.GetActiveObject("SldWorks.Application");
        }
        catch (COMException)
        {
            var type = Type.GetTypeFromProgID("SldWorks.Application");
            if (type == null)
                throw new Exception("SolidWorks is not installed.");
            sw = Activator.CreateInstance(type);
        }
        Set("ISldWorks", sw, "Visible", true);
        string working = (string)Call("ISldWorks", sw, "GetCurrentWorkingDirectory");
        var activeBefore = Get("ISldWorks", sw, "ActiveDoc");
        string activeTitle =
            activeBefore == null ? null : (string)Call("IModelDoc2", activeBefore, "GetTitle");
        var snapshotFiles = Directory.GetFiles(root, "*", SearchOption.AllDirectories);
        var snapshotNames =
            new HashSet<string>(snapshotFiles
                                    .Where(p => p.EndsWith(".sldprt", StringComparison.OrdinalIgnoreCase) ||
                                                p.EndsWith(".sldasm", StringComparison.OrdinalIgnoreCase))
                                    .Select(Path.GetFileName),
                                StringComparer.OrdinalIgnoreCase);
        foreach (var doc in Documents())
        {
            string file = DocPath(doc);
            original.Add(file);
            if (snapshotNames.Contains(Path.GetFileName(file)))
                throw new Exception(
                    "Close " + Path.GetFileName(file) +
                    " in SolidWorks before preparing this assembly. CutPilot uses an isolated copy.");
        }
        try
        {
            // Search only the downloaded snapshot. A reference resolving elsewhere aborts below.
            RelocateReferences(assembly, snapshotFiles);
            Call("ISldWorks", sw, "SetCurrentWorkingDirectory", Path.GetDirectoryName(assembly));

            int docType = assembly.EndsWith(".sldasm", StringComparison.OrdinalIgnoreCase) ? 2 : 1;
            string config = "";
            Progress("Opening " + Path.GetFileName(assembly) + " in SolidWorks");
            object model = OpenModel(assembly, docType, config);
            if (!String.Equals(Path.GetFullPath(DocPath(model)), assembly,
                               StringComparison.OrdinalIgnoreCase))
                throw new Exception(
                    "SolidWorks opened a different copy of this assembly. Close it and retry.");
            var manager = Get("IModelDoc2", model, "ConfigurationManager");
            config = (string)Get("IConfiguration",
                                 Get("IConfigurationManager", manager, "ActiveConfiguration"), "Name");
            Progress("Reading dependencies for " + Path.GetFileName(assembly));
            var assemblyFiles = new HashSet<string>(Dependencies(assembly), StringComparer.OrdinalIgnoreCase);
            var subassemblies = new List<Dictionary<string, object>>();
            var occurrences = new List<Dictionary<string, object>>();
            var definitions = new Dictionary<string, Dictionary<string, object>>(StringComparer.Ordinal);
            var documents = new Dictionary<string, object>(StringComparer.Ordinal);
            int skipped = 0;
            if (docType == 2)
            {
                Progress("Resolving lightweight components in " + Path.GetFileName(assembly));
                CheckAssemblyFeatures(model);
                Call("IAssemblyDoc", model, "ResolveAllLightWeightComponents", false);
                Progress("Rebuilding " + Path.GetFileName(assembly));
                if (!Convert.ToBoolean(Call("IModelDoc2", model, "ForceRebuild3", false)))
                    warnings.Add(
                        "Assembly rebuild incomplete. Verify component positions and quantities in SolidWorks.");
                Progress("Reading parts and placements");
                foreach (var component in Items(Call("IAssemblyDoc", model, "GetComponents", false)))
                {
                    try
                    {
                        if (Convert.ToBoolean(Call("IComponent2", component, "IsSuppressed")))
                        {
                            skipped++;
                            continue;
                        }
                        string file = (string)Call("IComponent2", component, "GetPathName");
                        var doc = Call("IComponent2", component, "GetModelDoc2");
                        if (doc == null)
                            throw new Exception("SolidWorks could not load geometry for " +
                                                Get("IComponent2", component, "Name2") + ".");
                        bool embedded = Convert.ToBoolean(Get("IComponent2", component, "IsVirtual"));
                        string relative;
                        if (embedded)
                        {
                            object owner = Call("IComponent2", component, "GetParent");
                            while (owner != null && Convert.ToBoolean(Get("IComponent2", owner, "IsVirtual")))
                                owner = Call("IComponent2", owner, "GetParent");
                            relative = owner == null
                                           ? Relative(assembly)
                                           : Relative(DocPath(Call("IComponent2", owner, "GetModelDoc2")));
                        }
                        else
                        {
                            relative = Relative(DocPath(doc));
                            if (File.Exists(file) &&
                                !String.Equals(Path.GetFullPath(DocPath(doc)), Path.GetFullPath(file),
                                               StringComparison.OrdinalIgnoreCase))
                                throw new Exception("SolidWorks resolved a different copy of " + relative +
                                                    ".");
                        }
                        assemblyFiles.Add(relative);
                        string configuration =
                            (string)Get("IComponent2", component, "ReferencedConfiguration");
                        if (interop.GetType("SolidWorks.Interop.sldworks.IAssemblyDoc", true)
                                .IsInstanceOfType(doc))
                        {
                            CheckAssemblyFeatures(doc);
                            if (!embedded)
                                subassemblies.Add(new Dictionary<string, object> {
                                    { "path", relative },
                                    { "configuration", configuration },
                                    { "name", (string)Get("IComponent2", component, "Name2") }
                                });
                            continue;
                        }
                        string title = embedded ? (string)Call("IModelDoc2", doc, "GetTitle") : "";
                        string key = relative + "\n" + configuration + (embedded ? "\n" + title : "");
                        if (!definitions.ContainsKey(key))
                        {
                            var dependencies = Dependencies(Path.Combine(root, relative));
                            assemblyFiles.UnionWith(dependencies);
                            definitions[key] =
                                new Dictionary<string, object> { { "key", key },
                                                                 { "path", relative },
                                                                 { "configuration", configuration },
                                                                 { "dependencies", dependencies } };
                            if (embedded)
                                definitions[key]["embeddedTitle"] = title;
                            documents[key] = doc;
                        }
                        occurrences.Add(new Dictionary<string, object> {
                            { "key", key },
                            { "name", (string)Get("IComponent2", component, "Name2") },
                            { "frame", Frame(Get("IComponent2", component, "Transform2")) }
                        });
                    }
                    catch (Exception e)
                    {
                        partialImport = true;
                        warnings.Add("Skipped component: " + e.Message);
                    }
                    if (occurrences.Count > 1000)
                        throw new Exception("This assembly has more than 1,000 part occurrences.");
                }
            }
            else
            {
                string relative = Relative(assembly), key = relative + "\n" + config;
                definitions[key] =
                    new Dictionary<string, object> { { "key", key },
                                                     { "path", relative },
                                                     { "configuration", config },
                                                     { "dependencies", Dependencies(assembly) } };
                documents[key] = model;
                occurrences.Add(
                    new Dictionary<string, object> { { "key", key },
                                                     { "name", Path.GetFileNameWithoutExtension(assembly) },
                                                     { "frame", Frame(null) } });
            }
            if (!occurrences.Any())
                throw new Exception("This configuration has no resolved part occurrences.");
            var versions = new Dictionary<string, object>((Dictionary<string, object>)request["versions"],
                                                          StringComparer.OrdinalIgnoreCase);
            string version = interop.FullName;
            int index = 0;
            foreach (var pair in definitions)
            {
                string configuration = (string)pair.Value["configuration"],
                       relative = (string)pair.Value["path"];
                try
                {
                    string keyHash = StepKey(pair.Value, versions, version);
                    string cached = keyHash == null
                                        ? null
                                        : Path.Combine((string)request["stepCache"], keyHash + ".step");
                    if (cached != null && LoadStep(cached))
                    {
                        pair.Value["step"] = cached;
                        Progress("Reusing " + Path.GetFileName(relative), ++index, definitions.Count);
                        continue;
                    }
                    Progress("Opening " + Path.GetFileName(relative), index, definitions.Count);
                    string filename = Path.Combine(root, relative.Replace('/', Path.DirectorySeparatorChar));
                    // A dependency loaded in an assembly can be hidden. Open its own
                    // document before changing configuration or exporting STEP.
                    bool embedded = pair.Value.ContainsKey("embeddedTitle");
                    var doc = embedded ? documents[pair.Key] : OpenModel(filename, 1, configuration);
                    string title = (string)Call("IModelDoc2", doc, "GetTitle");
                    object[] activation = { title, false, 1, 0 };
                    var active = Call("ISldWorks", sw, "ActivateDoc3", activation);
                    if (active == null)
                        throw new Exception("Could not activate " + title);
                    if (!String.Equals(DocPath(active), DocPath(doc), StringComparison.OrdinalIgnoreCase))
                        throw new Exception(
                            "SolidWorks activated a different part. Close duplicate filenames and retry.");
                    var partManager = Get("IModelDoc2", active, "ConfigurationManager");
                    string activeConfiguration =
                        (string)Get("IConfiguration",
                                    Get("IConfigurationManager", partManager, "ActiveConfiguration"), "Name");
                    if (activeConfiguration != configuration &&
                        !Convert.ToBoolean(Call("IModelDoc2", active, "ShowConfiguration2", configuration)))
                        throw new Exception("Could not activate configuration " + configuration + " in " +
                                            relative);
                    // Rebuild only the read-only copy to resolve external references; never save native CAD.
                    Progress("Rebuilding " + title, index, definitions.Count);
                    if (!Convert.ToBoolean(Call("IModelDoc2", active, "ForceRebuild3", false)))
                        warnings.Add(
                            relative +
                            " did not rebuild completely. Verify its exported profile in SolidWorks.");
                    Call("IModelDoc2", active, "ClearSelection2", true);
                    Progress("Exporting " + title + " to STEP", index, definitions.Count);
                    string step = Path.Combine(output, (index++).ToString("D4") + ".step");
                    object[] save = { step, 0, 1, null, 0, 0 };
                    if (!Convert.ToBoolean(Call("IModelDocExtension", Get("IModelDoc2", active, "Extension"),
                                                "SaveAs", save)) ||
                        !File.Exists(step))
                        throw new Exception("SolidWorks STEP export failed for " + title + " (" + save[4] +
                                            ").");
                    pair.Value["step"] = step;
                    if (cached != null && warnings.Count == 0)
                        SaveStep(cached, step);
                    Progress("Exported " + title, index, definitions.Count);
                    // Release this part's graphics window before opening the next.
                    // Its model remains available to the parent assembly if needed.
                    if (!embedded)
                        Call("ISldWorks", sw, "CloseDoc", title);
                }
                catch (Exception e)
                {
                    if (!pair.Value.ContainsKey("step"))
                        partialImport = true;
                    warnings.Add(relative + " (" + configuration + "): " + e.Message);
                }
            }

            return new { configuration = config,
                         assemblyFiles = assemblyFiles,
                         subassemblies = subassemblies.ToArray(),
                         definitions = definitions.Values.Where(d => d.ContainsKey("step")).ToArray(),
                         occurrences = occurrences.ToArray(),
                         suppressed = skipped,
                         partialImport = partialImport,
                         exportBlocked = exportBlocked,
                         warnings = warnings.ToArray() };
        }
        finally
        {
            // Close only documents opened from CutPilot's own snapshot; never close user documents.
            try
            {
                foreach (var doc in Documents())
                    try
                    {
                        string file = DocPath(doc);
                        if (!original.Contains(file) && file.StartsWith(root + Path.DirectorySeparatorChar,
                                                                        StringComparison.OrdinalIgnoreCase))
                            Call("ISldWorks", sw, "CloseDoc", (string)Call("IModelDoc2", doc, "GetTitle"));
                    }
                    catch
                    {
                    }
            }
            catch
            {
            }
            try
            {
                Call("ISldWorks", sw, "SetCurrentWorkingDirectory", working);
            }
            catch
            {
            }
            if (activeTitle != null)
                try
                {
                    object[] activation = { activeTitle, false, 1, 0 };
                    Call("ISldWorks", sw, "ActivateDoc3", activation);
                }
                catch
                {
                }
        }
    }
    static void CheckStepCache()
    {
        var file = "rib.sldprt";
        var versions = new Dictionary<string, object> { { file, "a" },
                                                        { "master.sldprt", "b" },
                                                        { "other.sldprt", "c" } };
        var part = new Dictionary<string, object> { { "key", file + "\nDefault" },
                                                    { "dependencies", new[] { file, "master.sldprt" } } };
        var originalKey = StepKey(part, versions, "v1");
        versions["other.sldprt"] = "d";
        if (originalKey == null || originalKey != StepKey(part, versions, "v1"))
            throw new Exception("Unrelated file invalidated STEP.");
        versions["master.sldprt"] = "e";
        if (originalKey == StepKey(part, versions, "v1"))
            throw new Exception("Changed dependency did not invalidate STEP.");
        versions.Remove(file);
        if (StepKey(part, versions, "v1") != null)
            throw new Exception("Missing dependency accepted for reuse.");
    }
    [STAThread]
    static int Main(string[] args)
    {
        Console.InputEncoding = new System.Text.UTF8Encoding(false);
        Console.OutputEncoding = new System.Text.UTF8Encoding(false);
        try
        {
            if (args.Length == 1 && args[0] == "--self-test")
            {
                CheckStepCache();
                json.Serialize(new { ok = true, result = "SolidWorks bridge available" });
                Console.WriteLine("{\"ok\":true}");
                return 0;
            }
            var request = json.Deserialize<Dictionary<string, object>>(Console.In.ReadToEnd());
            Console.WriteLine(json.Serialize(new { ok = true, result = Prepare(request) }));
            return 0;
        }
        catch (Exception e)
        {
            Console.WriteLine(
                json.Serialize(new { ok = false, error = e.Message, operation = e.Data["operation"] }));
            return 1;
        }
    }
}
